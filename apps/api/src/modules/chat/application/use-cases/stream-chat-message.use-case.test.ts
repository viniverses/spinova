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
import { defaultChatToolRegistry } from "../../infra/ai/zod-chat-tool.registry.ts";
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
const carolinePang = makeProduct("prod-3", "Pang", "Caroline Polachek", "279.90");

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

const createBaseDeps = () => ({
  embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2, 0.3]]) },
  knowledgeRetriever: { searchHybrid: vi.fn().mockResolvedValue([]) },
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
    findByTextMatch: vi.fn().mockResolvedValue([]),
    findByFilters: vi.fn().mockResolvedValue([]),
    searchByVector: vi.fn().mockResolvedValue([]),
    findRecommendations: vi.fn().mockResolvedValue([]),
  },
  toolRegistry: defaultChatToolRegistry,
});

const createMemoryThreadStore = (
  threadId = "11111111-1111-4111-8111-111111111111",
) => {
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
      async (input: {
        userId: string;
        title?: string | null;
        messages: AppendChatMessageInput[];
      }) => {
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
      async (input: {
        threadId: string;
        userId: string;
        messages: AppendChatMessageInput[];
      }) => {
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
    for (const chunk of turns[idx++] ?? []) yield chunk;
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
      [{ type: "delta", content: "Olá! Como posso ajudar?" }],
    ]);

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });
    const events = await collectEvents(useCase, "Oi!");

    expect(streamChatTurn).toHaveBeenCalledWith(
      expect.any(Array),
      { tools: defaultChatToolRegistry.definitions, temperature: 0 },
      undefined,
    );
    expect(deps.embedding.embed).not.toHaveBeenCalled();
    expect(events).toEqual([
      { type: "delta", content: "Olá! Como posso ajudar?" },
      { type: "done" },
    ]);
  });

  it("executes parallel tool calls, emits sources + products before text deltas, and passes toolChoice='none' on final synthesis round", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByTextMatch.mockResolvedValue([carolinePang]);
    deps.catalog.findByFilters.mockResolvedValue([akinaBest]);
    deps.knowledgeRetriever.searchHybrid.mockResolvedValue([sampleHelpChunk]);

    const { streamChatTurn, seenOptions } = scriptTurns([
      [
        { type: "delta", content: "Vou buscar no catálogo para você." },
        {
          type: "tool_calls",
          toolCalls: [
            { id: "tc-1", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { query: "Pang", limit: 1 } } },
            { id: "tc-2", function: { name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP, arguments: { query: "troca vinil" } } },
          ],
        },
      ],
      [{ type: "tool_calls", toolCalls: [{ function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc" } } }] }],
      [{ type: "tool_calls", toolCalls: [{ function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_desc" } } }] }],
      [{ type: "delta", content: "Sim, você pode trocar o **Pang** em até 30 dias." }],
    ]);

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });
    const events = await collectEvents(useCase, "Posso trocar o Pang?");

    expect(seenOptions.at(-1)).toEqual({
      tools: defaultChatToolRegistry.definitions,
      toolChoice: "none",
    });
    expect(
      events
        .filter((e) => e.type === "delta")
        .map((e) => e.content)
        .join(""),
    ).toBe("Sim, você pode trocar o **Pang** em até 30 dias.");
    const productsIdx = events.findIndex((e) => e.type === "products");
    const sourcesIdx = events.findIndex((e) => e.type === "sources");
    const deltaIdx = events.findIndex((e) => e.type === "delta");
    expect(productsIdx).toBeGreaterThan(-1);
    expect(sourcesIdx).toBeGreaterThan(-1);
    expect(productsIdx).toBeLessThan(deltaIdx);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("persists turns, replays clean [user, assistant] history on follow-up, supports regenerate, and rejects unknown threads", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByFilters.mockResolvedValue([akinaBest]);

    const { threadId, messages, store } = createMemoryThreadStore();
    const { streamChatTurn, seenMessages } = scriptTurns([
      [{ type: "tool_calls", toolCalls: [{ id: "tc-1", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc" } } }] }],
      [{ type: "delta", content: "O mais barato é BEST." }],
      [{ type: "delta", content: "Tudo bem, posso ajudar com mais algo?" }],
      [{ type: "delta", content: "Regenerado." }],
    ]);

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
      threadStore: store,
    });

    const turn1 = await collectEvents(useCase, "Qual o mais barato?");
    expect(turn1.find((e) => e.type === "thread")).toEqual({
      type: "thread",
      threadId,
    });

    await collectEvents(useCase, { threadId, message: "Obrigado!" });
    expect(seenMessages[2]?.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);

    await collectEvents(useCase, {
      threadId,
      message: "Obrigado!",
      regenerate: true,
    });
    expect(store.replaceMessagesFromSequence).toHaveBeenCalledTimes(1);
    expect(messages.at(-1)?.content).toBe("Regenerado.");

    await expect(
      collectEvents(useCase, {
        threadId: "22222222-2222-4222-8222-222222222222",
        message: "Oi",
      }),
    ).rejects.toBeInstanceOf(ChatThreadNotFoundError);

    const emptyUseCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: {
        streamChatTurn: scriptTurns([[{ type: "delta", content: "  " }]])
          .streamChatTurn,
      },
    });
    await expect(
      collectEvents(emptyUseCase, "Oi"),
    ).rejects.toBeInstanceOf(ChatServiceUnavailableError);
  });

  it("interleaves product cards round-robin across parallel tool calls up to 6", async () => {
    const deps = createBaseDeps();
    const cheap = [1, 2, 3, 4].map((n) =>
      makeProduct(`cheap-${n}`, `Cheap ${n}`, "Artist", "100.00"),
    );
    const expensive = [1, 2, 3, 4].map((n) =>
      makeProduct(`exp-${n}`, `Exp ${n}`, "Artist", "300.00"),
    );
    deps.catalog.findByFilters
      .mockResolvedValueOnce(cheap)
      .mockResolvedValueOnce(expensive);

    const { streamChatTurn } = scriptTurns([
      [
        {
          type: "tool_calls",
          toolCalls: [
            { id: "tc-1", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc" } } },
            { id: "tc-2", function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_desc" } } },
          ],
        },
      ],
      [{ type: "delta", content: "Aqui estão os mais baratos e mais caros." }],
    ]);

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });
    const events = await collectEvents(useCase, "Mais barato e mais caro?");
    const productsEvent = events.find((e) => e.type === "products");

    expect(productsEvent?.type).toBe("products");
    if (productsEvent?.type === "products") {
      expect(productsEvent.products.map((p) => p.id)).toEqual([
        "cheap-1",
        "exp-1",
        "cheap-2",
        "exp-2",
        "cheap-3",
        "exp-3",
      ]);
    }
  });

  it("logs structured turn telemetry aggregating tokens, rounds, and tools", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const deps = createBaseDeps();
      deps.catalog.findByFilters.mockResolvedValue([akinaBest]);

      const { streamChatTurn } = scriptTurns([
        [
          {
            type: "usage",
            usage: { promptTokens: 400, completionTokens: 25, totalTokens: 425 },
          },
          {
            type: "tool_calls",
            toolCalls: [
              {
                id: "tc-1",
                function: {
                  name: CHAT_TOOL_NAMES.QUERY_CATALOG,
                  arguments: { sortBy: "price_asc" },
                },
              },
            ],
          },
        ],
        [
          { type: "delta", content: "O mais barato é BEST." },
          {
            type: "usage",
            usage: { promptTokens: 520, completionTokens: 15, totalTokens: 535 },
          },
        ],
      ]);

      const useCase = new StreamChatMessageUseCase({
        ...deps,
        llmChat: { streamChatTurn },
      });
      await collectEvents(useCase, "Mais barato?");

      const turnCall = infoSpy.mock.calls.find((call) => call[0] === "[chat] turn");
      expect(turnCall).toBeDefined();
      expect(JSON.parse(String(turnCall?.[1]))).toMatchObject({
        status: "ok",
        rounds: 2,
        tools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
        productsCount: 1,
        sourcesCount: 0,
        tokens: { prompt: 920, completion: 40, total: 960 },
      });
    } finally {
      infoSpy.mockRestore();
    }
  });
});
