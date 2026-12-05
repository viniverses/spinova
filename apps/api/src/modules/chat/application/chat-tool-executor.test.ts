import { describe, expect, it, vi } from "vitest";

import { CHAT_TOOL_NAMES } from "../domain/chat-tools.ts";
import type {
  ChatRecommendedProduct,
  ChatUserContext,
  RetrievedKnowledgeChunk,
} from "../domain/chat.types.ts";
import { ChatToolExecutor } from "./chat-tool-executor.ts";

const akinaBest: ChatRecommendedProduct = {
  id: "prod-akina",
  title: "BEST",
  artist: { id: "art-1", name: "Akina Nakamori", slug: "akina-nakamori" },
  price: "184.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 8,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "1986-04-01",
  image: { url: "https://example.com/best.jpg", altText: "BEST" },
};

const markRonson: ChatRecommendedProduct = {
  id: "prod-mark",
  title: "Late Night Feelings",
  artist: { id: "art-2", name: "Mark Ronson", slug: "mark-ronson" },
  price: "184.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 7,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "2019-06-21",
  image: null,
};

const carolinePang: ChatRecommendedProduct = {
  id: "prod-caroline",
  title: "Pang",
  artist: { id: "art-3", name: "Caroline Polachek", slug: "caroline-polachek" },
  price: "279.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 10,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "2019-10-18",
  image: null,
};

const kaliUchis: ChatRecommendedProduct = {
  id: "prod-kali",
  title: "Red Moon In Venus",
  artist: { id: "art-4", name: "Kali Uchis", slug: "kali-uchis" },
  price: "279.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 10,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "2023-03-03",
  image: null,
};

const sampleUserContext: ChatUserContext = {
  recentOrders: [
    {
      id: "12345678-aaaa-bbbb-cccc-1234567890ab",
      status: "delivered",
      total: "279.90",
      createdAt: "2026-11-01T10:00:00.000Z",
      items: [
        {
          productId: carolinePang.id,
          title: carolinePang.title,
          artistName: carolinePang.artist.name,
          genre: "Art Pop",
          quantity: 1,
        },
      ],
    },
  ],
  purchasedProductIds: [carolinePang.id],
  purchasedArtists: [carolinePang.artist.name],
  preferredGenres: ["Art Pop"],
  wishlist: [
    {
      productId: akinaBest.id,
      title: akinaBest.title,
      artistName: akinaBest.artist.name,
      genre: null,
    },
  ],
  cart: [
    {
      productId: markRonson.id,
      title: markRonson.title,
      artistName: markRonson.artist.name,
      genre: null,
      quantity: 2,
      price: markRonson.price,
    },
  ],
};

const sampleHelpChunk: RetrievedKnowledgeChunk = {
  id: "chunk-help-1",
  sourceType: "help_topic",
  sourceId: "delivery",
  title: "Envios e Embalagem — Embalagem Blindada",
  content: "Caixas Mailing Armor para vinil.",
  metadata: {
    domain: "Base Spinova · Envio Especializado",
    helpTopicId: "delivery",
  },
  similarity: 0.88,
};

const createDeps = () => ({
  embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2, 0.3]]) },
  knowledgeRetriever: {
    searchSimilar: vi.fn().mockResolvedValue([]),
    searchHybrid: vi.fn().mockResolvedValue([]),
  },
  userContext: {
    getUserContext: vi.fn().mockResolvedValue(sampleUserContext),
    getOrders: vi.fn().mockResolvedValue({
      recentOrders: sampleUserContext.recentOrders,
      purchasedProductIds: sampleUserContext.purchasedProductIds,
      purchasedArtists: sampleUserContext.purchasedArtists,
      preferredGenres: sampleUserContext.preferredGenres,
    }),
    getWishlist: vi.fn().mockResolvedValue(sampleUserContext.wishlist),
    getCart: vi.fn().mockResolvedValue(sampleUserContext.cart ?? []),
  },
  catalog: {
    findByIds: vi.fn().mockResolvedValue([]),
    findByTextMatch: vi.fn().mockResolvedValue([]),
    findByFilters: vi.fn().mockResolvedValue([]),
    searchHybrid: vi.fn().mockResolvedValue([]),
    findRecommendations: vi.fn().mockResolvedValue([]),
  },
});

describe("ChatToolExecutor", () => {
  it("runs pure SQL findByFilters for store-wide cheapest/most-expensive queries without calling embed or searchHybrid", async () => {
    const deps = createDeps();
    deps.catalog.findByFilters.mockResolvedValue([akinaBest, markRonson]);
    const executor = new ChatToolExecutor(deps);

    const outcome = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.QUERY_CATALOG,
          arguments: { sortBy: "price_asc", format: "vinyl" },
        },
      },
      { userId: "user-1", userMessage: "Qual o vinil mais barato da loja?" },
    );

    expect(deps.catalog.findByFilters).toHaveBeenCalledWith({
      filter: { sortBy: "price_asc", format: "vinyl" },
      limit: 4,
    });
    expect(deps.catalog.findByTextMatch).not.toHaveBeenCalled();
    expect(deps.catalog.searchHybrid).not.toHaveBeenCalled();
    expect(deps.embedding.embed).not.toHaveBeenCalled();
    expect(outcome.products).toEqual([akinaBest, markRonson]);

    const parsed = JSON.parse(outcome.content) as {
      priceSummary: { extremePriceBrl: string; tiedCount: number };
    };
    expect(parsed.priceSummary).toMatchObject({
      extremePriceBrl: "R$ 184,90",
      tiedCount: 2,
    });
  });

  it("defends against stopword-only query strings (e.g. 'vinil mais caro da loja') and routes to pure SQL findByFilters", async () => {
    const deps = createDeps();
    deps.catalog.findByFilters.mockResolvedValue([carolinePang, kaliUchis]);
    const executor = new ChatToolExecutor(deps);

    const outcome = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.QUERY_CATALOG,
          arguments: {
            query: "vinil mais caro da loja",
            sortBy: "price_desc",
            format: "vinyl",
          },
        },
      },
      { userId: "user-1", userMessage: "Qual o vinil mais caro da loja?" },
    );

    expect(deps.catalog.findByFilters).toHaveBeenCalledWith({
      filter: { sortBy: "price_desc", format: "vinyl" },
      limit: 4,
    });
    expect(deps.catalog.findByTextMatch).not.toHaveBeenCalled();
    expect(deps.catalog.searchHybrid).not.toHaveBeenCalled();
    expect(deps.embedding.embed).not.toHaveBeenCalled();
    expect(outcome.products).toEqual([carolinePang, kaliUchis]);
  });

  it("defends against English generic query strings (e.g. 'most expensive vinyl') and routes to pure SQL findByFilters", async () => {
    const deps = createDeps();
    deps.catalog.findByFilters.mockResolvedValue([carolinePang, kaliUchis]);
    const executor = new ChatToolExecutor(deps);

    const outcome = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.QUERY_CATALOG,
          arguments: {
            query: "most expensive vinyl",
            sortBy: "price_desc",
            format: "vinyl",
          },
        },
      },
      { userId: "user-1", userMessage: "Qual o vinil mais caro da loja?" },
    );

    expect(deps.catalog.findByFilters).toHaveBeenCalledWith({
      filter: { sortBy: "price_desc", format: "vinyl" },
      limit: 4,
    });
    expect(deps.catalog.findByTextMatch).not.toHaveBeenCalled();
    expect(deps.catalog.searchHybrid).not.toHaveBeenCalled();
    expect(outcome.products).toEqual([carolinePang, kaliUchis]);
  });

  it("uses lexical search with filter first for artist/album queries and skips vector search when matched", async () => {
    const deps = createDeps();
    deps.catalog.findByTextMatch.mockResolvedValue([kaliUchis]);
    const executor = new ChatToolExecutor(deps);

    const outcome = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.QUERY_CATALOG,
          arguments: { query: "Kali Uchis", sortBy: "price_asc" },
        },
      },
      { userId: "user-1", userMessage: "Qual o vinil mais barato da Kali Uchis?" },
    );

    expect(deps.catalog.findByTextMatch).toHaveBeenCalledWith(
      "Kali Uchis",
      4,
      { sortBy: "price_asc" },
    );
    expect(deps.embedding.embed).not.toHaveBeenCalled();
    expect(deps.catalog.searchHybrid).not.toHaveBeenCalled();
    expect(outcome.products).toEqual([kaliUchis]);
  });

  it("falls back to semantic searchHybrid when lexical search finds no matches", async () => {
    const deps = createDeps();
    deps.catalog.findByTextMatch.mockResolvedValue([]);
    deps.catalog.searchHybrid.mockResolvedValue([carolinePang]);
    const executor = new ChatToolExecutor(deps);

    const outcome = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.QUERY_CATALOG,
          arguments: { query: "pop eletrônico etéreo" },
        },
      },
      { userId: "user-1", userMessage: "Tem pop eletrônico etéreo?" },
    );

    expect(deps.embedding.embed).toHaveBeenCalledWith(
      ["search_query: pop eletrônico etéreo"],
      undefined,
    );
    expect(deps.catalog.searchHybrid).toHaveBeenCalledWith({
      query: "pop eletrônico etéreo",
      queryEmbedding: [0.1, 0.2, 0.3],
      filter: {},
      minVectorSimilarity: 0.55,
      limit: 4,
    });
    expect(outcome.products).toEqual([carolinePang]);
  });

  it("excludes purchased, wishlist, and cart items on personalized recommendations", async () => {
    const deps = createDeps();
    deps.knowledgeRetriever.searchSimilar.mockResolvedValue([
      {
        id: "chunk-owned",
        sourceType: "product",
        sourceId: carolinePang.id,
        title: "Pang",
        content: "Pang",
        metadata: { productId: carolinePang.id },
        similarity: 0.9,
      },
    ]);
    deps.catalog.findRecommendations.mockResolvedValue([kaliUchis]);
    const executor = new ChatToolExecutor(deps);

    const outcome = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
          arguments: {},
        },
      },
      { userId: "user-1", userMessage: "Me recomenda um vinil pra mim" },
    );

    expect(deps.catalog.findRecommendations).toHaveBeenCalledWith({
      excludeProductIds: [carolinePang.id, akinaBest.id, markRonson.id],
      preferredGenres: ["Art Pop"],
      limit: 4,
    });
    expect(outcome.products).toEqual([kaliUchis]);
  });

  it("searches store help via hybrid FTS + vector retrieval and cleans source titles", async () => {
    const deps = createDeps();
    deps.knowledgeRetriever.searchHybrid.mockResolvedValue([sampleHelpChunk]);
    const executor = new ChatToolExecutor(deps);

    const outcome = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
          arguments: { query: "prazo de entrega e embalagem" },
        },
      },
      { userId: "user-1", userMessage: "Qual o prazo de entrega?" },
    );

    expect(deps.knowledgeRetriever.searchHybrid).toHaveBeenCalledWith({
      query: "prazo de entrega e embalagem",
      queryEmbedding: [0.1, 0.2, 0.3],
      sourceType: "help_topic",
      limit: 5,
      minSimilarity: 0.45,
      maxPerSource: 2,
    });
    expect(outcome.status).toBe("ok");
    expect(outcome.resultCount).toBe(1);
    expect(outcome.sources).toEqual([
      {
        id: "rag-delivery",
        title: "Envios e Embalagem",
        domain: "Base Spinova · Envio Especializado",
        helpTopicId: "delivery",
      },
    ]);
    expect(outcome.products).toEqual([]);
  });

  it("still answers search_store_help via FTS when embedding fails or times out", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const deps = createDeps();
      deps.embedding.embed.mockRejectedValue(new Error("Embed timeout"));
      deps.knowledgeRetriever.searchHybrid.mockResolvedValue([sampleHelpChunk]);
      const executor = new ChatToolExecutor(deps);

      const outcome = await executor.execute(
        {
          function: {
            name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
            arguments: { query: "Mailing Armor" },
          },
        },
        { userId: "user-1", userMessage: "Como funciona a Mailing Armor?" },
      );

      expect(deps.knowledgeRetriever.searchHybrid).toHaveBeenCalledWith({
        query: "Mailing Armor",
        queryEmbedding: [],
        sourceType: "help_topic",
        limit: 5,
        minSimilarity: 0.45,
        maxPerSource: 2,
      });
      expect(outcome.status).toBe("ok");
      expect(outcome.resultCount).toBe(1);
      expect(outcome.sources).toHaveLength(1);
      expect(JSON.parse(outcome.content)).toMatchObject({ totalReturned: 1 });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("scopes orders, wishlist, and cart tools strictly to session userId and hydrates live prices", async () => {
    const deps = createDeps();
    deps.catalog.findByIds
      .mockResolvedValueOnce([akinaBest])
      .mockResolvedValueOnce([markRonson]);
    const executor = new ChatToolExecutor(deps);

    const ordersOutcome = await executor.execute(
      { function: { name: CHAT_TOOL_NAMES.GET_MY_ORDERS, arguments: {} } },
      { userId: "user-42", userMessage: "Meus pedidos" },
    );
    expect(deps.userContext.getOrders).toHaveBeenCalledWith("user-42");
    expect(ordersOutcome.products).toEqual([]);

    const wishlistOutcome = await executor.execute(
      { function: { name: CHAT_TOOL_NAMES.GET_MY_WISHLIST, arguments: {} } },
      { userId: "user-42", userMessage: "Minha wishlist" },
    );
    expect(deps.userContext.getWishlist).toHaveBeenCalledWith("user-42");
    expect(wishlistOutcome.products).toEqual([akinaBest]);

    const cartOutcome = await executor.execute(
      { function: { name: CHAT_TOOL_NAMES.GET_MY_CART, arguments: {} } },
      { userId: "user-42", userMessage: "Meu carrinho" },
    );
    expect(deps.userContext.getCart).toHaveBeenCalledWith("user-42");
    expect(cartOutcome.products).toEqual([markRonson]);
    expect(JSON.parse(cartOutcome.content)).toMatchObject({
      totalItems: 2,
      subtotalBrl: "R$ 369,80",
    });
  });

  it("returns structured error JSON without throwing for unknown tools or DB failures", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const deps = createDeps();
      deps.catalog.findByFilters.mockRejectedValue(new Error("DB down"));
      const executor = new ChatToolExecutor(deps);

      const unknown = await executor.execute(
        { function: { name: "delete_database", arguments: {} } },
        { userId: "user-1", userMessage: "Oi" },
      );
      expect(JSON.parse(unknown.content)).toHaveProperty("error");
      expect(unknown.status).toBe("error");
      expect(unknown.errorMessage).toContain("delete_database");

      const failed = await executor.execute(
        {
          function: {
            name: CHAT_TOOL_NAMES.QUERY_CATALOG,
            arguments: { sortBy: "price_asc" },
          },
        },
        { userId: "user-1", userMessage: "Mais barato" },
      );
      expect(JSON.parse(failed.content)).toHaveProperty("error");
      expect(failed.status).toBe("error");
      expect(failed.errorMessage).toBe("DB down");
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
