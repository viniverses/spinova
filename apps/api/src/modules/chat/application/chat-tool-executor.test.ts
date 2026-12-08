import { describe, expect, it, vi } from "vitest";

import { CHAT_TOOL_NAMES } from "../domain/chat-tools.ts";
import type {
  ChatRecommendedProduct,
  ChatUserContext,
  RetrievedKnowledgeChunk,
} from "../domain/chat.types.ts";
import { defaultChatToolRegistry } from "../infra/ai/zod-chat-tool.registry.ts";
import type { CatalogSearchResult } from "./chat.ports.ts";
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

const catalogPage = (
  products: ChatRecommendedProduct[],
  overrides: Partial<CatalogSearchResult> = {},
): CatalogSearchResult => ({
  products,
  totalMatching: overrides.totalMatching ?? products.length,
  hasMore: overrides.hasMore ?? false,
  ...(overrides.includedPriceTies ? { includedPriceTies: true } : {}),
});

const createDeps = (overrides?: { expectedEmbeddingDimensions?: number }) => ({
  embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2, 0.3]]) },
  knowledgeRetriever: {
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
    findByTextMatch: vi.fn().mockResolvedValue(catalogPage([])),
    findByFilters: vi.fn().mockResolvedValue(catalogPage([])),
    searchByVector: vi.fn().mockResolvedValue([]),
    findRecommendations: vi.fn().mockResolvedValue([]),
  },
  toolRegistry: defaultChatToolRegistry,
  ...overrides,
});

describe("ChatToolExecutor", () => {
  it("runs pure SQL findByFilters when query is omitted without calling embed or searchByVector and reports ties/total", async () => {
    const deps = createDeps();
    deps.catalog.findByFilters.mockResolvedValue(
      catalogPage([akinaBest, markRonson], {
        totalMatching: 15,
        hasMore: true,
        includedPriceTies: true,
      }),
    );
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
    expect(deps.catalog.searchByVector).not.toHaveBeenCalled();
    expect(deps.embedding.embed).not.toHaveBeenCalled();
    expect(outcome.products).toEqual([akinaBest, markRonson]);
    expect(JSON.parse(outcome.content)).toMatchObject({
      totalReturned: 2,
      totalMatching: 15,
      hasMore: true,
      includedPriceTies: true,
    });
  });

  it("uses lexical search first for artist/album queries and skips vector search when matched", async () => {
    const deps = createDeps();
    deps.catalog.findByTextMatch.mockResolvedValue(catalogPage([kaliUchis]));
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
    expect(deps.catalog.searchByVector).not.toHaveBeenCalled();
    expect(outcome.products).toEqual([kaliUchis]);
  });

  it("falls back to vector-only searchByVector when lexical search finds no matches", async () => {
    const deps = createDeps();
    deps.catalog.findByTextMatch.mockResolvedValue(catalogPage([]));
    deps.catalog.searchByVector.mockResolvedValue([carolinePang]);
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
      ["pop eletrônico etéreo"],
      undefined,
    );
    expect(deps.catalog.searchByVector).toHaveBeenCalledWith({
      queryEmbedding: [0.1, 0.2, 0.3],
      filter: {},
      minVectorSimilarity: 0.55,
      limit: 4,
    });
    expect(outcome.products).toEqual([carolinePang]);
  });

  it("returns structured validation errors without touching catalog on parseError or invalid Zod args", async () => {
    const deps = createDeps();
    const executor = new ChatToolExecutor(deps);

    const parseFailed = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.QUERY_CATALOG,
          arguments: {},
        },
        parseError: "Argumentos JSON malformados na chamada de ferramenta.",
      },
      { userId: "user-1", userMessage: "Quero SZA" },
    );
    expect(JSON.parse(parseFailed.content)).toMatchObject({
      error: expect.stringContaining("query_catalog"),
      issues: ["Argumentos JSON malformados na chamada de ferramenta."],
    });
    expect(deps.catalog.findByFilters).not.toHaveBeenCalled();

    const invalidArgs = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.QUERY_CATALOG,
          arguments: { artist: "SZA", minPrice: 300, maxPrice: 100 },
        },
      },
      { userId: "user-1", userMessage: "SZA" },
    );
    const parsedInvalid = JSON.parse(invalidArgs.content) as {
      error: string;
      issues: string[];
    };
    expect(parsedInvalid.error).toContain("query_catalog");
    expect(parsedInvalid.issues.join(" ")).toContain("'artist'");
    expect(deps.catalog.findByFilters).not.toHaveBeenCalled();
    expect(deps.catalog.findByTextMatch).not.toHaveBeenCalled();
  });

  it("excludes purchased, wishlist, and cart items on personalized recommendations", async () => {
    const deps = createDeps();
    deps.catalog.searchByVector.mockResolvedValue([]);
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

    expect(deps.catalog.searchByVector).toHaveBeenCalledWith({
      queryEmbedding: [0.1, 0.2, 0.3],
      filter: { inStockOnly: true },
      excludeProductIds: [carolinePang.id, akinaBest.id, markRonson.id],
      minVectorSimilarity: 0.55,
      limit: 4,
    });
    expect(deps.catalog.findRecommendations).toHaveBeenCalledWith({
      excludeProductIds: [carolinePang.id, akinaBest.id, markRonson.id],
      preferredGenres: ["Art Pop"],
      limit: 4,
    });
    expect(outcome.products).toEqual([kaliUchis]);
  });

  it("embeds genreOrMood cleanly without taste dilution and flags unmatched genre fallback transparently", async () => {
    const deps = createDeps();
    deps.catalog.findByTextMatch.mockResolvedValue(catalogPage([]));
    deps.catalog.searchByVector.mockResolvedValue([]);
    deps.catalog.findRecommendations.mockResolvedValue([kaliUchis]);
    const executor = new ChatToolExecutor(deps);

    const unmatched = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
          arguments: { genreOrMood: "Jazz" },
        },
      },
      { userId: "user-1", userMessage: "Me recomenda algo de Jazz" },
    );

    expect(deps.embedding.embed).toHaveBeenCalledWith(["Jazz"], undefined);
    expect(JSON.parse(unmatched.content)).toMatchObject({
      requestedGenreOrMood: "Jazz",
      matchedGenreOrMood: false,
      note: expect.stringContaining('Não encontramos discos que correspondam diretamente a "Jazz"'),
    });

    // When genreOrMood matches at least 1 product, do not pad with unrelated fallback items
    const matchedDeps = createDeps();
    matchedDeps.catalog.findByTextMatch.mockResolvedValue(catalogPage([kaliUchis]));
    matchedDeps.catalog.searchByVector.mockResolvedValue([]);
    const matchedExecutor = new ChatToolExecutor(matchedDeps);

    const matched = await matchedExecutor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
          arguments: { genreOrMood: "R&B", limit: 4 },
        },
      },
      { userId: "user-1", userMessage: "Me recomenda R&B" },
    );

    expect(matchedDeps.catalog.findRecommendations).not.toHaveBeenCalled();
    expect(JSON.parse(matched.content)).toMatchObject({
      requestedGenreOrMood: "R&B",
      matchedGenreOrMood: true,
      totalReturned: 1,
    });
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

  it("degrades search_store_help to FTS when embedding fails or returns mismatched dimensions", async () => {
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
      expect(outcome.sources).toHaveLength(1);

      const dimDeps = createDeps({ expectedEmbeddingDimensions: 768 });
      dimDeps.embedding.embed.mockResolvedValue([Array(1536).fill(0.1)]);
      dimDeps.knowledgeRetriever.searchHybrid.mockResolvedValue([sampleHelpChunk]);
      const dimExecutor = new ChatToolExecutor(dimDeps);

      await dimExecutor.execute(
        {
          function: {
            name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
            arguments: { query: "frete" },
          },
        },
        { userId: "user-1", userMessage: "Como funciona o frete?" },
      );

      expect(dimDeps.knowledgeRetriever.searchHybrid).toHaveBeenCalledWith(
        expect.objectContaining({ query: "frete", queryEmbedding: [] }),
      );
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

  it("returns structured error JSON without throwing for unknown tools, DB failures, or aborted signals", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const deps = createDeps();
      deps.catalog.findByFilters.mockRejectedValue(new Error("DB down"));
      const executor = new ChatToolExecutor(deps);

      const unknown = await executor.execute(
        { function: { name: "delete_database", arguments: {} } },
        { userId: "user-1", userMessage: "Oi" },
      );
      expect(JSON.parse(unknown.content)).toMatchObject({
        error: expect.stringContaining("delete_database"),
      });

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
      expect(warnSpy).toHaveBeenCalled();

      const controller = new AbortController();
      controller.abort();
      const aborted = await executor.execute(
        { function: { name: CHAT_TOOL_NAMES.GET_MY_ORDERS, arguments: {} } },
        { userId: "user-1", userMessage: "Meus pedidos" },
        controller.signal,
      );
      expect(JSON.parse(aborted.content)).toEqual({ aborted: true });
      expect(deps.userContext.getOrders).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
