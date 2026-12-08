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
import {
  ChatToolExecutor,
  type ToolExecutionOutcome,
} from "../chat-tool-executor.ts";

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
  expectedEmbeddingDimensions?: number;
}

const MAX_TOOL_ROUNDS = 3;
const MAX_TOOL_CALLS_PER_ROUND = 4;
const MAX_RECOMMENDED_PRODUCTS = 6;
const MAX_THREAD_TITLE_CHARS = 80;

const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryVal]) => entryVal !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(",")}}`;
};

const getToolCallCacheKey = (call: ChatToolCall): string | null => {
  if (call.parseError) return null;
  return `${call.function.name}:${stableStringify(call.function.arguments ?? {})}`;
};

const toPersistedToolCalls = (calls: ChatToolCall[]): ChatToolCall[] =>
  calls.map((call) => ({
    ...(call.id ? { id: call.id } : {}),
    function: {
      name: call.function.name,
      arguments: call.function.arguments,
    },
  }));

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

export class StreamChatMessageUseCase implements StreamChatMessage {
  private readonly toolExecutor: ChatToolExecutor;

  constructor(private readonly deps: StreamChatMessageDependencies) {
    this.toolExecutor = new ChatToolExecutor({
      embedding: deps.embedding,
      knowledgeRetriever: deps.knowledgeRetriever,
      userContext: deps.userContext,
      catalog: deps.catalog,
      toolRegistry: deps.toolRegistry,
      expectedEmbeddingDimensions: deps.expectedEmbeddingDimensions,
    });
  }

  async *execute(
    input: SendChatMessageInput,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatStreamEvent, void, unknown> {
    if (signal?.aborted) return;

    const trimmedMessage = input.message.trim();

    let activeThreadId: string | undefined;
    let storedMessages: StoredChatMessage[] = [];
    let replaceRange: { fromSequence: number; expectedLastSequence: number } | null = null;

    if (this.deps.threadStore && input.threadId) {
      const existing = await this.deps.threadStore.findThreadById(
        input.threadId,
        input.userId,
      );
      if (!existing) throw new ChatThreadNotFoundError();
      if (signal?.aborted) return;

      activeThreadId = existing.id;
      yield { type: "thread", threadId: activeThreadId };

      storedMessages = await this.deps.threadStore.getMessages(
        activeThreadId,
        input.userId,
      );
      if (signal?.aborted) return;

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
    const products: ChatRecommendedProduct[] = [];
    const seenProductIds = new Set<string>();
    const sources: ChatSource[] = [];
    const seenSourceIds = new Set<string>();

    let finalReply = "";
    let metadataFlushed = true;
    let stepCounter = 0;
    const toolOutcomeCache = new Map<string, Promise<ToolExecutionOutcome>>();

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
              ...sources.map((s) => ({ id: s.id, title: s.title, domain: s.domain })),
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

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
      if (signal?.aborted) return;

      const allowTools = round < MAX_TOOL_ROUNDS;
      const pendingCalls: ChatToolCall[] = [];
      let roundText = "";

      const tools = this.deps.toolRegistry.definitions;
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
        if (signal?.aborted) return;

        if (chunk.type === "tool_calls") {
          if (allowTools) {
            pendingCalls.push(
              ...chunk.toolCalls.slice(0, MAX_TOOL_CALLS_PER_ROUND - pendingCalls.length),
            );
          }
          continue;
        }

        if (chunk.content.length > 0 && pendingCalls.length === 0) {
          yield* flushMetadata();
          roundText += chunk.content;
          yield { type: "delta", content: chunk.content };
        }
      }

      if (signal?.aborted) return;

      if (pendingCalls.length === 0) {
        finalReply = roundText;
        break;
      }

      const steps = pendingCalls.map((call) => ({
        call,
        id: `tool-${++stepCounter}-${call.function.name}`,
        labels: getToolActivityLabel(call.function.name),
      }));

      for (const step of steps) {
        yield {
          type: "activity",
          activity: { id: step.id, type: "step", label: step.labels.active, status: "active" },
        };
      }

      const outcomes = await Promise.all(
        steps.map(({ call }) => {
          const cacheKey = getToolCallCacheKey(call);
          if (cacheKey) {
            const cached = toolOutcomeCache.get(cacheKey);
            if (cached) return cached;
          }

          const execution = this.toolExecutor.execute(
            call,
            { userId: input.userId, userMessage: trimmedMessage },
            signal,
          );
          if (cacheKey) {
            toolOutcomeCache.set(cacheKey, execution);
          }
          return execution;
        }),
      );
      if (signal?.aborted) return;

      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i]!;
        const outcome = outcomes[i]!;

        yield {
          type: "activity",
          activity: { id: step.id, type: "step", label: step.labels.complete, status: "complete" },
        };

        for (const p of outcome.products) {
          if (products.length >= MAX_RECOMMENDED_PRODUCTS || seenProductIds.has(p.id)) continue;
          seenProductIds.add(p.id);
          products.push(p);
          metadataFlushed = false;
        }

        for (const s of outcome.sources) {
          if (seenSourceIds.has(s.id)) continue;
          seenSourceIds.add(s.id);
          sources.push(s);
          metadataFlushed = false;
        }
      }

      const persistedCalls = toPersistedToolCalls(pendingCalls);
      messages.push({ role: "assistant", content: roundText, tool_calls: persistedCalls });
      turnRecords.push({ role: "assistant", content: roundText, toolCalls: persistedCalls });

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

    if (signal?.aborted) return;

    const trimmedReply = finalReply.trim();
    if (!trimmedReply) {
      throw new ChatServiceUnavailableError(
        "O assistente não conseguiu gerar uma resposta agora. Tente novamente em instantes.",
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

      try {
        if (!activeThreadId) {
          const created = await this.deps.threadStore.createThreadWithMessages({
            userId: input.userId,
            title: buildThreadTitle(trimmedMessage),
            messages: turnRecords,
          });
          yield { type: "thread", threadId: created.id };
        } else if (replaceRange) {
          await this.deps.threadStore.replaceMessagesFromSequence({
            threadId: activeThreadId,
            userId: input.userId,
            fromSequence: replaceRange.fromSequence,
            expectedLastSequence: replaceRange.expectedLastSequence,
            messages: turnRecords,
          });
        } else {
          await this.deps.threadStore.appendMessages({
            threadId: activeThreadId,
            userId: input.userId,
            messages: turnRecords,
          });
        }
      } catch (error) {
        console.warn("[chat] Failed to persist chat turn", error);
      }
    }

    yield { type: "done" };
  }
}
