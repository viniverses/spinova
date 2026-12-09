import {
  ChatServiceUnavailableError,
  ChatThreadNotFoundError,
} from "../../domain/chat.errors.ts";
import { getToolActivityLabel } from "../../domain/chat-tools.ts";
import { buildStatefulCuratorMessages } from "../../domain/prompt-builder.ts";
import type {
  AppendChatMessageInput,
  ChatRecommendedProduct,
  ChatSource,
  ChatStreamEvent,
  ChatToolCall,
  LlmMessage,
  SendChatMessageInput,
  StoredChatMessage,
} from "../../domain/chat.types.ts";
import type {
  ChatCatalogPort,
  ChatThreadStorePort,
  ChatToolRegistryPort,
  ChatUserContextPort,
  EmbeddingPort,
  KnowledgeRetrieverPort,
  LlmChatPort,
} from "../chat.ports.ts";
import { ChatToolExecutor } from "../chat-tool-executor.ts";

export interface StreamChatMessage {
  execute(
    input: SendChatMessageInput,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatStreamEvent, void, unknown>;
}

export interface StreamChatMessageDependencies {
  embedding: EmbeddingPort;
  knowledgeRetriever: KnowledgeRetrieverPort;
  userContext: ChatUserContextPort;
  catalog: ChatCatalogPort;
  llmChat: LlmChatPort;
  toolRegistry: ChatToolRegistryPort;
  threadStore?: ChatThreadStorePort;
}

const MAX_TOOL_ROUNDS = 3;
const MAX_TOOL_CALLS_PER_ROUND = 4;
const MAX_RECOMMENDED_PRODUCTS = 6;
const MAX_THREAD_TITLE_CHARS = 80;
const PREAMBLE_BUFFER_CHARS = 140;

const buildThreadTitle = (message: string): string => {
  const singleLine = message.replace(/\s+/g, " ").trim();
  return singleLine.length <= MAX_THREAD_TITLE_CHARS
    ? singleLine
    : `${singleLine.slice(0, MAX_THREAD_TITLE_CHARS - 1).trimEnd()}…`;
};

const findLastTurnRange = (storedMessages: StoredChatMessage[]) => {
  for (let i = storedMessages.length - 1; i >= 0; i -= 1) {
    if (storedMessages[i]?.role === "user") {
      return {
        before: storedMessages.slice(0, i),
        fromSequence: storedMessages[i]!.sequence,
        expectedLastSequence: storedMessages.at(-1)!.sequence,
      };
    }
  }
  return null;
};

const interleaveProducts = (
  target: ChatRecommendedProduct[],
  seenIds: Set<string>,
  lists: ChatRecommendedProduct[][],
): boolean => {
  let added = false;
  const maxLen = Math.max(0, ...lists.map((l) => l.length));
  for (let idx = 0; idx < maxLen && target.length < MAX_RECOMMENDED_PRODUCTS; idx += 1) {
    for (const list of lists) {
      const product = list[idx];
      if (!product || target.length >= MAX_RECOMMENDED_PRODUCTS || seenIds.has(product.id)) {
        continue;
      }
      seenIds.add(product.id);
      target.push(product);
      added = true;
    }
  }
  return added;
};

export class StreamChatMessageUseCase implements StreamChatMessage {
  private readonly toolExecutor: ChatToolExecutor;

  constructor(private readonly deps: StreamChatMessageDependencies) {
    this.toolExecutor = new ChatToolExecutor({
      embedding: deps.embedding,
      knowledgeRetriever: deps.knowledgeRetriever,
      userContext: deps.userContext,
      catalog: deps.catalog,
      toolRegistry: deps.toolRegistry,
    });
  }

  async *execute(
    input: SendChatMessageInput,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatStreamEvent, void, unknown> {
    if (signal?.aborted) return;

    const startedAt = Date.now();
    const trimmedMessage = input.message.trim();

    let activeThreadId: string | undefined;
    let storedMessages: StoredChatMessage[] = [];
    let replaceRange: {
      fromSequence: number;
      expectedLastSequence: number;
    } | null = null;

    const products: ChatRecommendedProduct[] = [];
    const seenProductIds = new Set<string>();
    const sources: ChatSource[] = [];
    const seenSourceIds = new Set<string>();
    const toolsCalled: string[] = [];

    let rounds = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let hasUsage = false;
    let outcomeStatus: "ok" | "aborted" | "error" = "error";

    try {
      if (this.deps.threadStore && input.threadId) {
        const existing = await this.deps.threadStore.findThreadById(
          input.threadId,
          input.userId,
        );
        if (!existing) throw new ChatThreadNotFoundError();
        if (signal?.aborted) {
          outcomeStatus = "aborted";
          return;
        }

        activeThreadId = existing.id;
        yield { type: "thread", threadId: activeThreadId };

        storedMessages = await this.deps.threadStore.getMessages(
          activeThreadId,
          input.userId,
        );
        if (signal?.aborted) {
          outcomeStatus = "aborted";
          return;
        }

        if (input.regenerate) {
          const range = findLastTurnRange(storedMessages);
          if (range) {
            storedMessages = range.before;
            replaceRange = {
              fromSequence: range.fromSequence,
              expectedLastSequence: range.expectedLastSequence,
            };
          }
        }
      }

      const messages: LlmMessage[] = buildStatefulCuratorMessages({
        storedMessages,
        message: trimmedMessage,
      });

      const turnRecords: AppendChatMessageInput[] = [
        { role: "user", content: trimmedMessage },
      ];

      let finalReply = "";
      let metadataFlushed = true;
      let stepCounter = 0;

      const flushMetadata = function* (): Generator<ChatStreamEvent, void, unknown> {
        if (metadataFlushed) return;
        metadataFlushed = true;
        if (sources.length > 0 || products.length > 0) {
          yield {
            type: "activity",
            activity: {
              id: "rag-search",
              type: "search",
              query: trimmedMessage,
              results: [
                ...sources.map((s) => ({
                  id: s.id,
                  title: s.title,
                  domain: s.domain,
                })),
                ...products.slice(0, 3).map((p) => ({
                  id: `prod-${p.id}`,
                  title: `${p.title} — ${p.artist.name}`,
                  domain: "Catálogo Spinova",
                })),
              ],
            },
          };
        }
        if (sources.length > 0) yield { type: "sources", sources: [...sources] };
        if (products.length > 0) yield { type: "products", products: [...products] };
      };

      const tools = this.deps.toolRegistry.definitions;

      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        if (signal?.aborted) {
          outcomeStatus = "aborted";
          return;
        }

        rounds += 1;
        const allowTools = round < MAX_TOOL_ROUNDS;
        const pendingCalls: ChatToolCall[] = [];
        let roundText = "";
        let preambleBuffer = "";
        let preambleFlushed = !allowTools;

        const turnOptions = allowTools
          ? round === 0
            ? { tools, temperature: 0 }
            : { tools }
          : { tools, toolChoice: "none" as const };

        for await (const chunk of this.deps.llmChat.streamChatTurn(
          messages,
          turnOptions,
          signal,
        )) {
          if (signal?.aborted) {
            outcomeStatus = "aborted";
            return;
          }

          if (chunk.type === "usage") {
            promptTokens += chunk.usage.promptTokens;
            completionTokens += chunk.usage.completionTokens;
            totalTokens += chunk.usage.totalTokens;
            hasUsage = true;
            continue;
          }

          if (chunk.type === "tool_calls") {
            if (allowTools) {
              preambleBuffer = "";
              pendingCalls.push(
                ...chunk.toolCalls.slice(
                  0,
                  MAX_TOOL_CALLS_PER_ROUND - pendingCalls.length,
                ),
              );
            }
            continue;
          }

          if (chunk.content.length > 0 && pendingCalls.length === 0) {
            if (!preambleFlushed) {
              preambleBuffer += chunk.content;
              if (preambleBuffer.length > PREAMBLE_BUFFER_CHARS) {
                preambleFlushed = true;
                yield* flushMetadata();
                roundText += preambleBuffer;
                yield { type: "delta", content: preambleBuffer };
                preambleBuffer = "";
              }
            } else {
              yield* flushMetadata();
              roundText += chunk.content;
              yield { type: "delta", content: chunk.content };
            }
          }
        }

        if (signal?.aborted) {
          outcomeStatus = "aborted";
          return;
        }

        if (pendingCalls.length === 0) {
          if (preambleBuffer.length > 0) {
            yield* flushMetadata();
            roundText += preambleBuffer;
            yield { type: "delta", content: preambleBuffer };
          }
          finalReply = roundText;
          break;
        }

        const steps = pendingCalls.map((call) => ({
          call,
          id: `tool-${++stepCounter}-${call.function.name}`,
          labels: getToolActivityLabel(call.function.name),
        }));
        toolsCalled.push(...steps.map((s) => s.call.function.name));

        for (const step of steps) {
          yield {
            type: "activity",
            activity: {
              id: step.id,
              type: "step",
              label: step.labels.active,
              status: "active",
            },
          };
        }

        const outcomes = await Promise.all(
          steps.map(({ call }) =>
            this.toolExecutor.execute(
              call,
              { userId: input.userId, userMessage: trimmedMessage },
              signal,
            ),
          ),
        );
        if (signal?.aborted) {
          outcomeStatus = "aborted";
          return;
        }

        for (let i = 0; i < steps.length; i += 1) {
          const step = steps[i]!;
          const outcome = outcomes[i]!;

          yield {
            type: "activity",
            activity: {
              id: step.id,
              type: "step",
              label: step.labels.complete,
              status: "complete",
            },
          };

          for (const s of outcome.sources) {
            if (seenSourceIds.has(s.id)) continue;
            seenSourceIds.add(s.id);
            sources.push(s);
            metadataFlushed = false;
          }
        }

        if (
          interleaveProducts(
            products,
            seenProductIds,
            outcomes.map((o) => o.products),
          )
        ) {
          metadataFlushed = false;
        }

        const cleanCalls: ChatToolCall[] = pendingCalls.map((call) => ({
          ...(call.id ? { id: call.id } : {}),
          function: call.function,
        }));
        messages.push({
          role: "assistant",
          content: roundText,
          tool_calls: cleanCalls,
        });
        turnRecords.push({
          role: "assistant",
          content: roundText,
          toolCalls: cleanCalls,
        });

        for (let i = 0; i < pendingCalls.length; i += 1) {
          const call = pendingCalls[i]!;
          const outcome = outcomes[i]!;
          messages.push({
            role: "tool",
            tool_name: call.function.name,
            ...(call.id ? { tool_call_id: call.id } : {}),
            content: outcome.content,
          });
          turnRecords.push({
            role: "tool",
            toolName: call.function.name,
            toolCallId: call.id ?? null,
            content: outcome.content,
          });
        }
      }

      if (signal?.aborted) {
        outcomeStatus = "aborted";
        return;
      }

      const trimmedReply = finalReply.trim();
      if (!trimmedReply) {
        throw new ChatServiceUnavailableError(
          "The assistant could not generate a response right now. Please try again in a moment.",
        );
      }

      yield* flushMetadata();

      if (this.deps.threadStore) {
        turnRecords.push({
          role: "assistant",
          content: trimmedReply,
          sources: sources.length > 0 ? [...sources] : null,
          products: products.length > 0 ? [...products] : null,
        });

        const createdThreadId = await this.persistTurn({
          threadStore: this.deps.threadStore,
          userId: input.userId,
          activeThreadId,
          replaceRange,
          trimmedMessage,
          turnRecords,
        });
        if (createdThreadId) {
          activeThreadId = createdThreadId;
          yield { type: "thread", threadId: createdThreadId };
        }
      }

      outcomeStatus = "ok";
      yield { type: "done" };
    } finally {
      console.info(
        "[chat] turn",
        JSON.stringify({
          status: outcomeStatus,
          threadId: activeThreadId ?? null,
          rounds,
          tools: toolsCalled,
          productsCount: products.length,
          sourcesCount: sources.length,
          durationMs: Date.now() - startedAt,
          ...(hasUsage
            ? {
                tokens: {
                  prompt: promptTokens,
                  completion: completionTokens,
                  total: totalTokens,
                },
              }
            : {}),
        }),
      );
    }
  }

  private async persistTurn(params: {
    threadStore: ChatThreadStorePort;
    userId: string;
    activeThreadId?: string;
    replaceRange: { fromSequence: number; expectedLastSequence: number } | null;
    trimmedMessage: string;
    turnRecords: AppendChatMessageInput[];
  }): Promise<string | undefined> {
    try {
      if (!params.activeThreadId) {
        const created = await params.threadStore.createThreadWithMessages({
          userId: params.userId,
          title: buildThreadTitle(params.trimmedMessage),
          messages: params.turnRecords,
        });
        return created.id;
      }
      if (params.replaceRange) {
        await params.threadStore.replaceMessagesFromSequence({
          threadId: params.activeThreadId,
          userId: params.userId,
          fromSequence: params.replaceRange.fromSequence,
          expectedLastSequence: params.replaceRange.expectedLastSequence,
          messages: params.turnRecords,
        });
        return undefined;
      }
      await params.threadStore.appendMessages({
        threadId: params.activeThreadId,
        userId: params.userId,
        messages: params.turnRecords,
      });
    } catch (error) {
      console.warn("[chat] Failed to persist chat turn", error);
    }
    return undefined;
  }
}
