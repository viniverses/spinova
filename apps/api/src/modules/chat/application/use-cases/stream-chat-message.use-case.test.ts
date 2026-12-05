import { describe, expect, it, vi } from "vitest";

import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import { CHAT_TOOLS, CHAT_TOOL_NAMES } from "../../domain/chat-tools.ts";
import type {
  ChatLlmStreamChunk,
  ChatRecommendedProduct,
  ChatStreamEvent,
  ChatUserContext,
  LlmMessage,
  RetrievedKnowledgeChunk,
} from "../../domain/chat.types.ts";
import {
  StreamChatMessageUseCase,
  type ChatStreamSummary,
} from "./stream-chat-message.use-case.ts";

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
const markRonson = makeProduct(
  "prod-2",
  "Late Night Feelings",
  "Mark Ronson",
  "184.90",
);
const carolinePang = makeProduct(
  "prod-3",
  "Pang",
  "Caroline Polachek",
  "279.90",
);
const kaliUchis = makeProduct(
  "prod-4",
  "Red Moon In Venus",
  "Kali Uchis",
  "279.90",
);

const sampleHelpChunk: RetrievedKnowledgeChunk = {
  id: "chunk-help-1",
  sourceType: "help_topic",
  sourceId: "returns",
  title: "Trocas e Devoluções — Garantia",
  content: "Troca garantida em até 30 dias para vinil empenado.",
  metadata: {
    domain: "Base Spinova · Garantia",
    helpTopicId: "returns",
  },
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
  knowledgeRetriever: {
    searchSimilar: vi.fn().mockResolvedValue([]),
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
    findByTextMatch: vi.fn().mockResolvedValue([]),
    findByFilters: vi.fn().mockResolvedValue([]),
    searchHybrid: vi.fn().mockResolvedValue([]),
    findRecommendations: vi.fn().mockResolvedValue([]),
  },
});

const collectEvents = async (
  useCase: StreamChatMessageUseCase,
  message: string,
  history: Array<{ role: "user" | "assistant"; content: string }> = [],
  signal?: AbortSignal,
): Promise<ChatStreamEvent[]> => {
  const events: ChatStreamEvent[] = [];
  for await (const event of useCase.execute(
    { userId: "user-1", message, history },
    signal,
  )) {
    events.push(event);
  }
  return events;
};

describe("StreamChatMessageUseCase (tool calling)", () => {
  it("streams direct replies with zero tool/DB/embed calls for greetings", async () => {
    const deps = createBaseDeps();
    const streamChatTurn = vi.fn().mockImplementation(async function* () {
      yield { type: "delta", content: "Olá! " } satisfies ChatLlmStreamChunk;
      yield {
        type: "delta",
        content: "Como posso ajudar você hoje?",
      } satisfies ChatLlmStreamChunk;
    });

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });

    const events = await collectEvents(useCase, "Oi, tudo bem?");

    expect(streamChatTurn).toHaveBeenCalledTimes(1);
    expect(streamChatTurn).toHaveBeenCalledWith(
      expect.any(Array),
      { tools: CHAT_TOOLS, temperature: 0 },
      undefined,
    );
    expect(deps.embedding.embed).not.toHaveBeenCalled();
    expect(deps.catalog.findByFilters).not.toHaveBeenCalled();
    expect(events).toEqual([
      { type: "delta", content: "Olá! " },
      { type: "delta", content: "Como posso ajudar você hoje?" },
      { type: "done" },
    ]);
  });

  it("executes query_catalog tool call for cheapest vinyl, emits activities + products, and streams grounded reply", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByFilters.mockResolvedValue([akinaBest, markRonson]);

    const seenMessagesSnapshots: LlmMessage[][] = [];
    const streamChatTurn = vi
      .fn()
      .mockImplementation(async function* (messages: LlmMessage[]) {
        seenMessagesSnapshots.push([...messages]);
        if (seenMessagesSnapshots.length === 1) {
          yield {
            type: "tool_calls",
            toolCalls: [
              {
                id: "tc-1",
                function: {
                  name: CHAT_TOOL_NAMES.QUERY_CATALOG,
                  arguments: { sortBy: "price_asc", format: "vinyl" },
                },
              },
            ],
          } satisfies ChatLlmStreamChunk;
          return;
        }
        yield {
          type: "delta",
          content:
            "Os vinis mais baratos da loja são **BEST** (Akina Nakamori) e **Late Night Feelings** (Mark Ronson), empatados por R$ 184,90!",
        } satisfies ChatLlmStreamChunk;
      });

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });

    const events = await collectEvents(
      useCase,
      "Qual o vinil mais barato da loja?",
    );

    expect(streamChatTurn).toHaveBeenCalledTimes(2);
    expect(deps.embedding.embed).not.toHaveBeenCalled();

    // Verify tool call + tool response messages were appended for round 2
    const secondRoundMessages = seenMessagesSnapshots[1]!;
    expect(secondRoundMessages.at(-2)).toMatchObject({
      role: "assistant",
      tool_calls: [
        {
          id: "tc-1",
          function: {
            name: "query_catalog",
            arguments: { sortBy: "price_asc", format: "vinyl" },
          },
        },
      ],
    });
    expect(secondRoundMessages.at(-1)).toMatchObject({
      role: "tool",
      tool_name: "query_catalog",
      tool_call_id: "tc-1",
    });

    const productsEvent = events.find((e) => e.type === "products");
    expect(
      productsEvent?.type === "products" && productsEvent.products,
    ).toEqual([akinaBest, markRonson]);

    const productsIdx = events.findIndex((e) => e.type === "products");
    const firstDeltaIdx = events.findIndex((e) => e.type === "delta");
    expect(productsIdx).toBeGreaterThan(-1);
    expect(productsIdx).toBeLessThan(firstDeltaIdx);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("balances products across parallel cheapest + most expensive tool calls", async () => {
    const deps = createBaseDeps();
    const extraCheapA = makeProduct("prod-5", "Timely!!", "Anri", "185.90");
    const extraCheapB = makeProduct("prod-6", "CAPRISONGS", "FKA twigs", "199.90");
    const extraExpA = makeProduct("prod-7", "choke enough", "Oklou", "276.90");
    const extraExpB = makeProduct("prod-8", "Blonde", "Frank Ocean", "266.90");

    deps.catalog.findByFilters.mockImplementation(async ({ filter }) =>
      filter.sortBy === "price_asc"
        ? [akinaBest, markRonson, extraCheapA, extraCheapB]
        : [carolinePang, kaliUchis, extraExpA, extraExpB],
    );

    let callCount = 0;
    const streamChatTurn = vi.fn().mockImplementation(async function* () {
      callCount += 1;
      if (callCount === 1) {
        yield {
          type: "tool_calls",
          toolCalls: [
            {
              id: "tc-asc",
              function: {
                name: CHAT_TOOL_NAMES.QUERY_CATALOG,
                arguments: { sortBy: "price_asc", format: "vinyl" },
              },
            },
            {
              id: "tc-desc",
              function: {
                name: CHAT_TOOL_NAMES.QUERY_CATALOG,
                arguments: { sortBy: "price_desc", format: "vinyl" },
              },
            },
          ],
        } satisfies ChatLlmStreamChunk;
        return;
      }
      yield {
        type: "delta",
        content: "Mais baratos: R$ 184,90. Mais caros: R$ 279,90.",
      } satisfies ChatLlmStreamChunk;
    });

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });

    const events = await collectEvents(
      useCase,
      "Qual o vinil mais barato e o mais caro da loja?",
    );

    const productsEvent = events.find((e) => e.type === "products");
    expect(
      productsEvent?.type === "products" &&
        productsEvent.products.map((p) => p.id),
    ).toEqual([
      akinaBest.id,
      markRonson.id,
      extraCheapA.id,
      carolinePang.id,
      kaliUchis.id,
      extraExpA.id,
    ]);
  });

  it("combines catalog and store-help tools in parallel and emits both sources and products", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByTextMatch.mockResolvedValue([carolinePang]);
    deps.knowledgeRetriever.searchHybrid.mockResolvedValue([sampleHelpChunk]);

    let callCount = 0;
    const streamChatTurn = vi.fn().mockImplementation(async function* () {
      callCount += 1;
      if (callCount === 1) {
        yield {
          type: "tool_calls",
          toolCalls: [
            {
              function: {
                name: CHAT_TOOL_NAMES.QUERY_CATALOG,
                arguments: { query: "Pang Caroline Polachek", limit: 1 },
              },
            },
            {
              function: {
                name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
                arguments: { query: "troca vinil empenado" },
              },
            },
          ],
        } satisfies ChatLlmStreamChunk;
        return;
      }
      yield {
        type: "delta",
        content: "Sim, você pode trocar o **Pang** em até 30 dias.",
      } satisfies ChatLlmStreamChunk;
    });

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });

    const events = await collectEvents(
      useCase,
      "Se o Pang da Caroline Polachek vier empenado, posso trocar?",
    );

    const sourcesEvent = events.find((e) => e.type === "sources");
    const productsEvent = events.find((e) => e.type === "products");
    expect(sourcesEvent?.type === "sources" && sourcesEvent.sources[0]?.helpTopicId).toBe(
      "returns",
    );
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      carolinePang,
    ]);
  });

  it("deduplicates repeated identical tool calls and enforces MAX_TOOL_ROUNDS by omitting tools on final round", async () => {
    const deps = createBaseDeps();
    deps.catalog.findByFilters.mockResolvedValue([akinaBest]);

    const optionsSeen: Array<unknown> = [];
    const streamChatTurn = vi
      .fn()
      .mockImplementation(async function* (_messages, options) {
        optionsSeen.push(options);
        if (options?.tools) {
          yield {
            type: "tool_calls",
            toolCalls: [
              {
                function: {
                  name: CHAT_TOOL_NAMES.QUERY_CATALOG,
                  arguments: { sortBy: "price_asc", format: "vinyl" },
                },
              },
            ],
          } satisfies ChatLlmStreamChunk;
          return;
        }
        yield {
          type: "delta",
          content: "O vinil mais barato é **BEST** por R$ 184,90.",
        } satisfies ChatLlmStreamChunk;
      });

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });

    const events = await collectEvents(
      useCase,
      "Qual o vinil mais barato da loja?",
    );

    // 3 tool rounds + 1 final forced synthesis round without tools = 4 turns
    expect(streamChatTurn).toHaveBeenCalledTimes(4);
    expect(optionsSeen[0]).toEqual({ tools: CHAT_TOOLS, temperature: 0 });
    expect(optionsSeen[1]).toEqual({ tools: CHAT_TOOLS });
    expect(optionsSeen[2]).toEqual({ tools: CHAT_TOOLS });
    expect(optionsSeen[3]).toBeUndefined();
    // Cached after round 0 so DB was queried only once!
    expect(deps.catalog.findByFilters).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("throws ChatServiceUnavailableError when the LLM produces only whitespace", async () => {
    const deps = createBaseDeps();
    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: {
        streamChatTurn: vi.fn().mockImplementation(async function* () {
          yield { type: "delta", content: "   " } satisfies ChatLlmStreamChunk;
        }),
      },
    });

    await expect(collectEvents(useCase, "Oi")).rejects.toBeInstanceOf(
      ChatServiceUnavailableError,
    );
  });

  it("stops immediately when AbortSignal is aborted", async () => {
    const deps = createBaseDeps();
    const controller = new AbortController();
    controller.abort();
    const streamChatTurn = vi.fn();

    const useCase = new StreamChatMessageUseCase({
      ...deps,
      llmChat: { streamChatTurn },
    });

    const events = await collectEvents(useCase, "Oi", [], controller.signal);
    expect(events).toEqual([]);
    expect(streamChatTurn).not.toHaveBeenCalled();
  });

  it("reports per-tool observability summary including empty and failed tool calls", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const deps = createBaseDeps();
      deps.catalog.findByTextMatch.mockResolvedValue([]);
      deps.catalog.searchHybrid.mockResolvedValue([]);
      deps.knowledgeRetriever.searchHybrid.mockRejectedValue(
        new Error("Postgres timeout"),
      );

      let capturedSummary: ChatStreamSummary | undefined;
      let callCount = 0;
      const streamChatTurn = vi.fn().mockImplementation(async function* () {
        callCount += 1;
        if (callCount === 1) {
          yield {
            type: "tool_calls",
            toolCalls: [
              {
                id: "tc-empty",
                function: {
                  name: CHAT_TOOL_NAMES.QUERY_CATALOG,
                  arguments: { query: "Beatles" },
                },
              },
              {
                id: "tc-fail",
                function: {
                  name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
                  arguments: { query: "troca" },
                },
              },
            ],
          } satisfies ChatLlmStreamChunk;
          return;
        }
        yield {
          type: "delta",
          content: "Não encontrei esse disco no catálogo no momento.",
        } satisfies ChatLlmStreamChunk;
      });

      const useCase = new StreamChatMessageUseCase({
        ...deps,
        llmChat: { streamChatTurn },
        onStreamComplete: (summary) => {
          capturedSummary = summary;
        },
      });

      await collectEvents(useCase, "Tem Beatles e como troco?");

      expect(capturedSummary).toBeDefined();
      expect(capturedSummary?.rounds).toBe(2);
      expect(capturedSummary?.toolCalls).toBe(2);
      expect(capturedSummary?.emptyToolCalls).toBe(1);
      expect(capturedSummary?.failedToolCalls).toBe(1);
      expect(capturedSummary?.tools).toEqual([
        expect.objectContaining({
          round: 0,
          name: CHAT_TOOL_NAMES.QUERY_CATALOG,
          args: { query: "Beatles" },
          status: "empty",
          resultCount: 0,
          cached: false,
        }),
        expect.objectContaining({
          round: 0,
          name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
          args: { query: "troca" },
          status: "error",
          resultCount: 0,
          cached: false,
          error: "Postgres timeout",
        }),
      ]);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
