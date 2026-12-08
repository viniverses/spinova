import { describe, expect, it, vi } from "vitest";

import {
  ChatServiceUnavailableError,
  ChatThreadNotFoundError,
} from "../../domain/chat.errors.ts";
import { CHAT_TOOL_NAMES } from "../../domain/chat-tools.ts";
import type {
  AppendChatMessageInput,
  ChatLlmStreamChunk,
  ChatRecommendedProduct,
  ChatStreamEvent,
  ChatUserContext,
  LlmMessage,
  RetrievedKnowledgeChunk,
  StoredChatMessage,
} from "../../domain/chat.types.ts";
import {
  CHAT_TOOLS,
  defaultChatToolRegistry,
} from "../../infra/ai/zod-chat-tool.registry.ts";
import type { CatalogSearchResult } from "../chat.ports.ts";
import { StreamChatMessageUseCase } from "./stream-chat-message.use-case.ts";

const makeProduct = (
  id: string,
  title: string,
  artistName: string,
  price: string,
): ChatRecommendedProduct => ({
  id,
  title,
  artist: {
    id: `art-${id}`,
    name: artistName,
    slug: artistName.toLowerCase().replace(/\s+/g, "-"),
  },
  price,
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 10,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "2023-03-03",
  image: { url: `https://example.com/${id}.jpg`, altText: title },
});

const akinaBest = makeProduct("prod-1", "BEST", "Akina Nakamori", "184.90");
const markRonson = makeProduct("prod-2", "Late Night Feelings", "Mark Ronson", "184.90");
const carolinePang = makeProduct("prod-3", "Pang", "Caroline Polachek", "279.90");
const kaliUchis = makeProduct("prod-4", "Red Moon In Venus", "Kali Uchis", "279.90");

const sampleHelpChunk: RetrievedKnowledgeChunk = {
  id: "chunk-help-1",
  sourceType: "help_topic",
  sourceId: "returns",
  title: "Trocas e Devoluções — Garantia",
  content: "Troca garantida em até 30 dias para vinil empenado.",
  metadata: { domain: "Base Spinova · Garantia", helpTopicId: "returns" },
  similarity: 0.87,
};

const emptyUserContext: ChatUserContext = {
  recentOrders: [],
  purchasedProductIds: [],
  purchasedArtists: [],
  preferredGenres: [],
  wishlist: [],
  cart: [],
};

const catalogPage = (
  products: ChatRecommendedProduct[],
): CatalogSearchResult => ({
  products,
  totalMatching: products.length,
  hasMore: false,
});

const createBaseDeps = () => ({
  embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2, 0.3]]) },
  knowledgeRetriever: {
    searchHybrid: vi.fn().mockResolvedValue([]),
  },
  userContext: {
    getUserContext: vi.fn().mockResolvedValue(emptyUserContext),
    getOrders: vi.fn().mockResolvedValue({
      recentOrders: [],
      purchasedProductIds: [],
      purchasedArtists: [],
      preferredGenres: [],
    }),
    getWishlist: vi.fn().mockResolvedValue([]),
    getCart: vi.fn().mockResolvedValue([]),
  },
  catalog: {
    findByIds: vi.fn().mockResolvedValue([]),
    findByTextMatch: vi.fn().mockResolvedValue(catalogPage([])),
    findByFilters: vi.fn().mockResolvedValue(catalogPage([])),
    searchByVector: vi.fn().mockResolvedValue([]),
    findRecommendations: vi.fn().mockResolvedValue([]),
  },
  toolRegistry: defaultChatToolRegistry,
});

const createMemoryThreadStore = (threadId = "11111111-1111-4111-8111-111111111111") => {
  const messages: StoredChatMessage[] = [];
  const push = (tid: string, batch: AppendChatMessageInput[]) => {
    const base = messages.at(-1)?.sequence ?? 0;
    batch.forEach((m, i) => {
      messages.push({
        id: `msg-${base + i + 1}`,
        threadId: tid,
        sequence: base + i + 1,
        role: m.role,
        content: m.content,
        toolCalls: m.toolCalls ?? null,
        toolName: m.toolName ?? null,
        toolCallId: m.toolCallId ?? null,
        sources: m.sources ?? null,
        products: m.products ?? null,
        createdAt: "2026-12-04T20:00:00.000Z",
      });
    });
  };

  const store = {
    createThreadWithMessages: vi.fn(
      async (input: { userId: string; title?: string | null; messages: AppendChatMessageInput[] }) => {
        push(threadId, input.messages);
        return {
          id: threadId,
          title: input.title ?? null,
          createdAt: "2026-12-04T20:00:00.000Z",
          updatedAt: "2026-12-04T20:00:00.000Z",
        };
      },
    ),
    findThreadById: vi.fn(async (id: string) =>
      id === threadId
        ? {
            id: threadId,
            title: "Thread",
            createdAt: "2026-12-04T20:00:00.000Z",
            updatedAt: "2026-12-04T20:00:00.000Z",
          }
        : null,
    ),
    listThreads: vi.fn().mockResolvedValue([]),
    deleteThread: vi.fn().mockResolvedValue(true),
    getMessages: vi.fn(async () => [...messages]),
    appendMessages: vi.fn(
      async (input: { threadId: string; userId: string; messages: AppendChatMessageInput[] }) => {
        push(input.threadId, input.messages);
      },
    ),
    replaceMessagesFromSequence: vi.fn(
      async (input: {
        threadId: string;
        userId: string;
        fromSequence: number;
        expectedLastSequence: number;
        messages: AppendChatMessageInput[];
      }) => {
        if ((messages.at(-1)?.sequence ?? 0) === input.expectedLastSequence) {
          const kept = messages.filter((m) => m.sequence < input.fromSequence);
          messages.splice(0, messages.length, ...kept);
        }
        push(input.threadId, input.messages);
      },
    ),
  };

  return { threadId, messages, store };
};

const scriptTurns = (turns: ChatLlmStreamChunk[][]) => {
  const seenMessages: LlmMessage[][] = [];
  const seenOptions: unknown[] = [];
  let idx = 0;

  const streamChatTurn = vi.fn(async function* (
    messages: LlmMessage[],
    options?: unknown,
  ) {
    seenMessages.push([...messages]);
    seenOptions.push(options);
    const chunks = turns[idx++] ?? [];
    for (const chunk of chunks) yield chunk;
  });

  return { streamChatTurn, seenMessages, seenOptions };
};

const collectEvents = async (
  useCase: StreamChatMessageUseCase,
  input: string | { message: string; threadId?: string; regenerate?: boolean },
  signal?: AbortSignal,
): Promise<ChatStreamEvent[]> => {
  const params = typeof input === "string" ? { message: input } : input;
  const events: ChatStreamEvent[] = [];
  for await (const event of useCase.execute({ userId: "user-1", ...params }, signal)) {
    events.push(event);
  }
  return events;
};

describe("StreamChatMessageUseCase", () => {
  it("streams direct replies with zero tool/DB/embed calls for greetings", async () => {
    const deps = createBaseDeps();
    const { streamChatTurn } = scriptTurns([
      [
        { type: "delta", content: "Olá! " },
        { type: "delta", content: "Como posso ajudar?" },
      ],
    ]);

    const useCase = new StreamChatMessageUseCase({ ...deps, llmChat: { streamChatTurn } });
    const events = await collectEvents(useCase, "Oi, tudo bem?");

    expect(streamChatTurn).toHaveBeenCalledWith(
      expect.any(Array),
      { tools: CHAT_TOOLS, temperature: 0 },
      undefined,
    );
    expect(deps.embedding.embed).not.toHaveBeenCalled();
    expect(deps.catalog.findByFilters).not.toHaveBeenCalled();
    expect(events).toEqual([
      { type: "delta", content: "Olá! " },
      { type: "delta", content: "Como posso ajudar?" },
      { type: "done" },
    ]);
  });

  it("executes parallel tool calls, emits sources + products before text deltas, and feeds tool results back to the LLM", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByTextMatch.mockResolvedValue(catalogPage([carolinePang]));
    deps.knowledgeRetriever.searchHybrid.mockResolvedValue([sampleHelpChunk]);

    const { streamChatTurn, seenMessages } = scriptTurns([
      [
        {
          type: "tool_calls",
          toolCalls: [
            { id: "tc-1", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { query: "Pang", limit: 1 } } },
            { id: "tc-2", function: { name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP, arguments: { query: "troca vinil" } } },
          ],
        },
      ],
      [{ type: "delta", content: "Sim, você pode trocar o **Pang** em até 30 dias." }],
    ]);

    const useCase = new StreamChatMessageUseCase({ ...deps, llmChat: { streamChatTurn } });
    const events = await collectEvents(useCase, "Se o Pang vier empenado, posso trocar?");

    expect(seenMessages[1]?.at(-3)).toMatchObject({ role: "assistant" });
    expect(seenMessages[1]?.at(-2)).toMatchObject({ role: "tool", tool_call_id: "tc-1" });
    expect(seenMessages[1]?.at(-1)).toMatchObject({ role: "tool", tool_call_id: "tc-2" });

    const productsIdx = events.findIndex((e) => e.type === "products");
    const sourcesIdx = events.findIndex((e) => e.type === "sources");
    const deltaIdx = events.findIndex((e) => e.type === "delta");
    expect(productsIdx).toBeGreaterThan(-1);
    expect(sourcesIdx).toBeGreaterThan(-1);
    expect(productsIdx).toBeLessThan(deltaIdx);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("deduplicates identical tool calls within the same turn while still replying to every tool_call_id", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByFilters.mockResolvedValue(catalogPage([akinaBest]));

    const { streamChatTurn, seenMessages } = scriptTurns([
      [
        {
          type: "tool_calls",
          toolCalls: [
            { id: "tc-a", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc", format: "vinyl" } } },
            { id: "tc-b", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { format: "vinyl", sortBy: "price_asc" } } },
          ],
        },
      ],
      [
        {
          type: "tool_calls",
          toolCalls: [
            { id: "tc-c", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc", format: "vinyl" } } },
          ],
        },
      ],
      [{ type: "delta", content: "O vinil mais barato é **BEST**." }],
    ]);

    const useCase = new StreamChatMessageUseCase({ ...deps, llmChat: { streamChatTurn } });
    const events = await collectEvents(useCase, "Qual o vinil mais barato?");

    expect(deps.catalog.findByFilters).toHaveBeenCalledTimes(1);
    expect(seenMessages[1]?.filter((m) => m.role === "tool")).toHaveLength(2);
    expect(seenMessages[2]?.filter((m) => m.role === "tool")).toHaveLength(3);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("enforces MAX_TOOL_ROUNDS by passing toolChoice='none' on the final synthesis round", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByFilters.mockResolvedValue(catalogPage([akinaBest]));

    const { streamChatTurn, seenOptions } = scriptTurns([
      [{ type: "tool_calls", toolCalls: [{ function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc" } } }] }],
      [{ type: "tool_calls", toolCalls: [{ function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_desc" } } }] }],
      [{ type: "tool_calls", toolCalls: [{ function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "release_desc" } } }] }],
      [{ type: "delta", content: "O vinil mais barato é **BEST**." }],
    ]);

    const useCase = new StreamChatMessageUseCase({ ...deps, llmChat: { streamChatTurn } });
    const events = await collectEvents(useCase, "Qual o vinil mais barato?");

    expect(streamChatTurn).toHaveBeenCalledTimes(4);
    expect(seenOptions).toEqual([
      { tools: CHAT_TOOLS, temperature: 0 },
      { tools: CHAT_TOOLS },
      { tools: CHAT_TOOLS },
      { tools: CHAT_TOOLS, toolChoice: "none" },
    ]);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("throws ChatServiceUnavailableError on whitespace-only replies and stops on AbortSignal", async () => {
    const deps = createBaseDeps();
    const { streamChatTurn } = scriptTurns([[{ type: "delta", content: "   " }]]);
    const useCase = new StreamChatMessageUseCase({ ...deps, llmChat: { streamChatTurn } });

    await expect(collectEvents(useCase, "Oi")).rejects.toBeInstanceOf(
      ChatServiceUnavailableError,
    );

    const controller = new AbortController();
    controller.abort();
    const spy = vi.fn();
    const abortedUseCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn: spy },
    });
    expect(await collectEvents(abortedUseCase, "Oi", controller.signal)).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("persists turns atomically, replays tool_calls on follow-up, supports regenerate, and avoids orphan threads on failure", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByFilters
      .mockResolvedValueOnce(catalogPage([carolinePang, kaliUchis]))
      .mockResolvedValueOnce(catalogPage([akinaBest, markRonson]))
      .mockResolvedValueOnce(catalogPage([akinaBest]));

    const { threadId, messages, store } = createMemoryThreadStore();
    const { streamChatTurn, seenMessages } = scriptTurns([
      [{ type: "tool_calls", toolCalls: [{ id: "tc-exp", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_desc" } } }] }],
      [{ type: "delta", content: "Os mais caros são Pang e Red Moon In Venus." }],
      [{ type: "tool_calls", toolCalls: [{ id: "tc-cheap", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc" } } }] }],
      [{ type: "delta", content: "Os mais baratos são BEST e Late Night Feelings." }],
      [{ type: "tool_calls", toolCalls: [{ id: "tc-retry", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc" } } }] }],
      [{ type: "delta", content: "Regenerado: destaque para BEST." }],
    ]);

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
      threadStore: store,
    });

    // Turn 1: creates thread + messages atomically
    const turn1 = await collectEvents(useCase, "Quais os mais caros?");
    expect(store.createThreadWithMessages).toHaveBeenCalledTimes(1);
    expect(turn1.find((e) => e.type === "thread")).toEqual({ type: "thread", threadId });
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);

    // Turn 2: replays real tool_calls + tool output
    await collectEvents(useCase, { threadId, message: "E os mais baratos?" });
    expect(seenMessages[2]?.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
    ]);
    expect(messages).toHaveLength(8);

    // Regenerate Turn 2: replaces atomically without duplicating
    await collectEvents(useCase, { threadId, message: "E os mais baratos?", regenerate: true });
    expect(store.replaceMessagesFromSequence).toHaveBeenCalledWith(
      expect.objectContaining({ threadId, fromSequence: 5, expectedLastSequence: 8 }),
    );
    expect(messages).toHaveLength(8);
    expect(messages.at(-1)?.content).toContain("Regenerado");

    // Rejects unknown threadId
    await expect(
      collectEvents(useCase, { threadId: "22222222-2222-4222-8222-222222222222", message: "Oi" }),
    ).rejects.toBeInstanceOf(ChatThreadNotFoundError);

    // Does not create orphan thread on empty reply
    const failingStore = createMemoryThreadStore().store;
    const failingUseCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn: scriptTurns([[{ type: "delta", content: "  " }]]).streamChatTurn },
      threadStore: failingStore,
    });
    await expect(collectEvents(failingUseCase, "Oi")).rejects.toBeInstanceOf(
      ChatServiceUnavailableError,
    );
    expect(failingStore.createThreadWithMessages).not.toHaveBeenCalled();
  });
});
