import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import { CHAT_TOOLS, getToolActivityLabel } from "../../domain/chat-tools.ts";
import { buildCuratorMessages } from "../../domain/prompt-builder.ts";
import type {
  ChatRecommendedProduct,
  ChatSource,
  ChatStreamEvent,
  ChatToolCall,
  LlmMessage,
  SendChatMessageInput,
} from "../../domain/chat.types.ts";
import type {
  ChatCatalogPort,
  ChatUserContextPort,
  EmbeddingPort,
  KnowledgeRetrieverPort,
  LlmChatPort,
} from "../chat.ports.ts";
import {
  ChatToolExecutor,
  type ToolExecutionOutcome,
  type ToolExecutionStatus,
} from "../chat-tool-executor.ts";

export interface ChatToolCallTrace {
  round: number;
  name: string;
  args: Record<string, unknown>;
  status: ToolExecutionStatus;
  resultCount: number;
  productsCount: number;
  sourcesCount: number;
  embedMs: number;
  retrievalMs: number;
  cached: boolean;
  error?: string;
}

export interface ChatStreamSummary {
  rounds: number;
  embedMs: number;
  retrievalMs: number;
  ttftMs: number | null;
  totalMs: number;
  toolCalls: number;
  emptyToolCalls: number;
  failedToolCalls: number;
  tools: ChatToolCallTrace[];
  sources: number;
  products: number;
}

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
  onStreamComplete?: (summary: ChatStreamSummary) => void;
}

const MAX_TOOL_ROUNDS = 3;
const MAX_TOOL_CALLS_PER_ROUND = 4;
const MAX_RECOMMENDED_PRODUCTS = 6;

const canonicalizeValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (typeof value === "object" && value !== null) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
};

const buildToolCacheKey = (call: ChatToolCall): string =>
  `${call.function.name}:${JSON.stringify(canonicalizeValue(call.function.arguments))}`;

/**
 * Balances products across multiple tool batches (e.g. cheapest + most expensive)
 * while preserving each batch's internal order and capping at `maxProducts`.
 */
const mergeProductGroups = (
  groups: ChatRecommendedProduct[][],
  maxProducts: number,
): ChatRecommendedProduct[] => {
  const nonEmpty = groups.filter((group) => group.length > 0);
  if (nonEmpty.length === 0) return [];
  if (nonEmpty.length === 1) {
    const seen = new Set<string>();
    const unique: ChatRecommendedProduct[] = [];
    for (const product of nonEmpty[0]!) {
      if (seen.has(product.id)) continue;
      seen.add(product.id);
      unique.push(product);
      if (unique.length >= maxProducts) break;
    }
    return unique;
  }

  const perGroupQuota = Math.max(1, Math.floor(maxProducts / nonEmpty.length));
  const seen = new Set<string>();
  const result: ChatRecommendedProduct[] = [];

  for (const group of nonEmpty) {
    let taken = 0;
    for (const product of group) {
      if (result.length >= maxProducts || taken >= perGroupQuota) break;
      if (seen.has(product.id)) continue;
      seen.add(product.id);
      result.push(product);
      taken += 1;
    }
  }

  if (result.length < maxProducts) {
    for (const group of nonEmpty) {
      for (const product of group) {
        if (result.length >= maxProducts) break;
        if (seen.has(product.id)) continue;
        seen.add(product.id);
        result.push(product);
      }
    }
  }

  return result;
};

export class StreamChatMessageUseCase implements StreamChatMessage {
  private readonly toolExecutor: ChatToolExecutor;

  constructor(private readonly deps: StreamChatMessageDependencies) {
    this.toolExecutor = new ChatToolExecutor({
      embedding: deps.embedding,
      knowledgeRetriever: deps.knowledgeRetriever,
      userContext: deps.userContext,
      catalog: deps.catalog,
    });
  }

  async *execute(
    input: SendChatMessageInput,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatStreamEvent, void, unknown> {
    if (signal?.aborted) return;

    const startedAt = Date.now();
    const trimmedMessage = input.message.trim();
    const messages: LlmMessage[] = buildCuratorMessages({
      message: trimmedMessage,
      history: input.history,
    });

    const toolCache = new Map<string, ToolExecutionOutcome>();
    const toolTraces: ChatToolCallTrace[] = [];
    const productGroups: ChatRecommendedProduct[][] = [];
    const collectedSources: ChatSource[] = [];
    const seenSourceIds = new Set<string>();

    let roundsExecuted = 0;
    let totalEmbedMs = 0;
    let totalRetrievalMs = 0;
    let totalToolCalls = 0;
    let emptyToolCalls = 0;
    let failedToolCalls = 0;
    let ttftMs: number | null = null;
    let emittedText = false;
    let metadataDirty = false;
    let stepCounter = 0;

    const flushMetadata = function* (): Generator<ChatStreamEvent, void, unknown> {
      if (!metadataDirty) return;
      metadataDirty = false;

      const products = mergeProductGroups(
        productGroups,
        MAX_RECOMMENDED_PRODUCTS,
      );

      if (collectedSources.length > 0 || products.length > 0) {
        yield {
          type: "activity",
          activity: {
            id: "rag-search",
            type: "search",
            query: trimmedMessage,
            results: [
              ...collectedSources.map((s) => ({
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

      if (collectedSources.length > 0) {
        yield { type: "sources", sources: [...collectedSources] };
      }

      if (products.length > 0) {
        yield { type: "products", products };
      }
    };

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
      if (signal?.aborted) return;

      roundsExecuted = round + 1;
      const allowTools = round < MAX_TOOL_ROUNDS;
      const pendingToolCalls: ChatToolCall[] = [];
      let roundText = "";
      let needsParagraphBreak = emittedText;

      const turnStartedAt = Date.now();

      const turnOptions = allowTools
        ? round === 0
          ? { tools: CHAT_TOOLS, temperature: 0 }
          : { tools: CHAT_TOOLS }
        : undefined;

      for await (const chunk of this.deps.llmChat.streamChatTurn(
        messages,
        turnOptions,
        signal,
      )) {
        if (signal?.aborted) return;

        if (chunk.type === "tool_calls") {
          for (const call of chunk.toolCalls) {
            if (pendingToolCalls.length < MAX_TOOL_CALLS_PER_ROUND) {
              pendingToolCalls.push(call);
            }
          }
          continue;
        }

        if (chunk.content.length > 0 && pendingToolCalls.length === 0) {
          if (metadataDirty) {
            yield* flushMetadata();
          }

          if (needsParagraphBreak && chunk.content.trim().length > 0) {
            needsParagraphBreak = false;
            yield { type: "delta", content: "\n\n" };
          }

          if (ttftMs === null) {
            ttftMs = Date.now() - turnStartedAt;
          }
          if (chunk.content.trim().length > 0) {
            emittedText = true;
          }
          roundText += chunk.content;
          yield { type: "delta", content: chunk.content };
        }
      }

      if (signal?.aborted) return;

      if (pendingToolCalls.length === 0) {
        break;
      }

      const stepEntries = pendingToolCalls.map((call) => {
        stepCounter += 1;
        return {
          call,
          stepId: `tool-${stepCounter}-${call.function.name}`,
          labels: getToolActivityLabel(
            call.function.name,
            call.function.arguments,
          ),
        };
      });

      for (const entry of stepEntries) {
        yield {
          type: "activity",
          activity: {
            id: entry.stepId,
            type: "step",
            label: entry.labels.active,
            status: "active",
          },
        };
      }

      const executions = await Promise.all(
        stepEntries.map(async ({ call }) => {
          const cacheKey = buildToolCacheKey(call);
          const cached = toolCache.get(cacheKey);
          if (cached) return { outcome: cached, cached: true };

          const outcome = await this.toolExecutor.execute(
            call,
            { userId: input.userId, userMessage: trimmedMessage },
            signal,
          );
          if (!signal?.aborted) {
            toolCache.set(cacheKey, outcome);
          }
          return { outcome, cached: false };
        }),
      );

      if (signal?.aborted) return;

      totalToolCalls += pendingToolCalls.length;

      for (let i = 0; i < stepEntries.length; i += 1) {
        const entry = stepEntries[i]!;
        const { outcome, cached } = executions[i]!;
        const embedMs = cached ? 0 : outcome.embedMs;
        const retrievalMs = cached ? 0 : outcome.retrievalMs;

        totalEmbedMs += embedMs;
        totalRetrievalMs += retrievalMs;

        if (outcome.status === "empty") {
          emptyToolCalls += 1;
        } else if (outcome.status === "error") {
          failedToolCalls += 1;
        }

        toolTraces.push({
          round,
          name: entry.call.function.name,
          args: entry.call.function.arguments,
          status: outcome.status,
          resultCount: outcome.resultCount,
          productsCount: outcome.products.length,
          sourcesCount: outcome.sources.length,
          embedMs,
          retrievalMs,
          cached,
          ...(outcome.errorMessage ? { error: outcome.errorMessage } : {}),
        });

        yield {
          type: "activity",
          activity: {
            id: entry.stepId,
            type: "step",
            label: entry.labels.complete,
            status: "complete",
          },
        };

        if (outcome.products.length > 0) {
          productGroups.push(outcome.products);
          metadataDirty = true;
        }

        for (const source of outcome.sources) {
          if (seenSourceIds.has(source.id)) continue;
          seenSourceIds.add(source.id);
          collectedSources.push(source);
          metadataDirty = true;
        }
      }

      messages.push({
        role: "assistant",
        content: roundText,
        tool_calls: pendingToolCalls,
      });

      for (let i = 0; i < pendingToolCalls.length; i += 1) {
        const call = pendingToolCalls[i]!;
        const { outcome } = executions[i]!;
        messages.push({
          role: "tool",
          tool_name: call.function.name,
          ...(call.id ? { tool_call_id: call.id } : {}),
          content: outcome.content,
        });
      }
    }

    if (signal?.aborted) return;

    if (!emittedText) {
      throw new ChatServiceUnavailableError(
        "O assistente não conseguiu gerar uma resposta agora. Tente novamente em instantes.",
      );
    }

    const finalProducts = mergeProductGroups(
      productGroups,
      MAX_RECOMMENDED_PRODUCTS,
    );
    const summary: ChatStreamSummary = {
      rounds: roundsExecuted,
      embedMs: totalEmbedMs,
      retrievalMs: totalRetrievalMs,
      ttftMs,
      totalMs: Date.now() - startedAt,
      toolCalls: totalToolCalls,
      emptyToolCalls,
      failedToolCalls,
      tools: toolTraces,
      sources: collectedSources.length,
      products: finalProducts.length,
    };

    this.deps.onStreamComplete?.(summary);

    if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
      console.info("[chat] Completed stream", summary);
    }

    yield { type: "done" };
  }
}
