import { describe, expect, it, vi } from "vitest";

import { CHAT_TOOL_NAMES } from "../domain/chat-tools.ts";
import type {
  ChatRecommendedProduct,
  ChatUserContext,
  RetrievedKnowledgeChunk,
} from "../domain/chat.types.ts";
import { defaultChatToolRegistry } from "../infra/ai/zod-chat-tool.registry.ts";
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
  recentOrders: [],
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
  cart: [],
};

const sampleHelpChunk: RetrievedKnowledgeChunk = {
  id: "chunk-help-1",
  sourceType: "help_topic",
  sourceId: "delivery",
  title: "Envios e Embalagem — Embalagem Blindada",
  content: "Caixas Mailing Armor para vinil.",
  metadata: { domain: "Base Spinova · Envio", helpTopicId: "delivery" },
  similarity: 0.88,
};

const createDeps = () => ({
  embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2, 0.3]]) },
  knowledgeRetriever: { searchHybrid: vi.fn().mockResolvedValue([]) },
  userContext: {
    getUserContext: vi.fn().mockResolvedValue(sampleUserContext),
    getOrders: vi.fn().mockResolvedValue({
      recentOrders: [],
      purchasedProductIds: [],
      purchasedArtists: [],
      preferredGenres: [],
    }),
    getWishlist: vi.fn().mockResolvedValue(sampleUserContext.wishlist),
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

describe("ChatToolExecutor", () => {
  it("uses SQL findByFilters when query is omitted and lexical-first with vector fallback when query is given", async () => {
    const deps = createDeps();
    deps.catalog.findByFilters.mockResolvedValue([akinaBest]);
    deps.catalog.findByTextMatch
      .mockResolvedValueOnce([kaliUchis])
      .mockResolvedValueOnce([]);
    deps.catalog.searchByVector.mockResolvedValue([carolinePang]);
    const executor = new ChatToolExecutor(deps);

    const byFilter = await executor.execute(
      { function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { sortBy: "price_asc" } } },
      { userId: "u1", userMessage: "Mais barato" },
    );
    expect(byFilter.products).toEqual([akinaBest]);
    expect(deps.embedding.embed).not.toHaveBeenCalled();

    const byLexical = await executor.execute(
      { function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { query: "Kali Uchis" } } },
      { userId: "u1", userMessage: "Kali Uchis" },
    );
    expect(byLexical.products).toEqual([kaliUchis]);
    expect(deps.embedding.embed).not.toHaveBeenCalled();

    const byVector = await executor.execute(
      { function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { query: "pop etéreo" } } },
      { userId: "u1", userMessage: "pop etéreo" },
    );
    expect(byVector.products).toEqual([carolinePang]);
    expect(JSON.parse(byVector.content)).toMatchObject({
      matchedBySemanticSimilarity: true,
    });
  });

  it("returns structured validation errors on parseError or invalid Zod args without hitting DB", async () => {
    const deps = createDeps();
    const executor = new ChatToolExecutor(deps);

    const parseFail = await executor.execute(
      {
        function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: {} },
        parseError: "Argumentos JSON malformados.",
      },
      { userId: "u1", userMessage: "SZA" },
    );
    expect(JSON.parse(parseFail.content)).toMatchObject({
      error: expect.stringContaining("query_catalog"),
    });

    const invalidArgs = await executor.execute(
      { function: { name: CHAT_TOOL_NAMES.QUERY_CATALOG, arguments: { artist: "SZA" } } },
      { userId: "u1", userMessage: "SZA" },
    );
    expect(JSON.parse(invalidArgs.content)).toMatchObject({
      error: expect.stringContaining("query_catalog"),
    });
    expect(deps.catalog.findByFilters).not.toHaveBeenCalled();
  });

  it("excludes owned/wishlist items on recommendations and flags unmatched genreOrMood fallback", async () => {
    const deps = createDeps();
    deps.catalog.findByTextMatch.mockResolvedValue([]);
    deps.catalog.searchByVector.mockResolvedValue([]);
    deps.catalog.findRecommendations.mockResolvedValue([kaliUchis]);
    const executor = new ChatToolExecutor(deps);

    const outcome = await executor.execute(
      {
        function: {
          name: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
          arguments: { genreOrMood: "Jazz" },
        },
      },
      { userId: "u1", userMessage: "Me recomenda Jazz" },
    );

    expect(deps.embedding.embed).toHaveBeenCalledWith(["Jazz"], undefined);
    expect(deps.catalog.findRecommendations).toHaveBeenCalledWith({
      excludeProductIds: [carolinePang.id, akinaBest.id],
      preferredGenres: ["Art Pop"],
      limit: 4,
    });
    expect(JSON.parse(outcome.content)).toMatchObject({
      requestedGenreOrMood: "Jazz",
      matchedGenreOrMood: false,
    });
  });

  it("degrades help search to FTS on embedding failure and skips retries during cooldown", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const deps = createDeps();
      deps.embedding.embed.mockRejectedValue(new Error("ECONNREFUSED"));
      deps.knowledgeRetriever.searchHybrid.mockResolvedValue([sampleHelpChunk]);
      const executor = new ChatToolExecutor(deps);

      const first = await executor.execute(
        { function: { name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP, arguments: { query: "frete" } } },
        { userId: "u1", userMessage: "frete" },
      );
      await executor.execute(
        { function: { name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP, arguments: { query: "troca" } } },
        { userId: "u1", userMessage: "troca" },
      );

      expect(deps.embedding.embed).toHaveBeenCalledTimes(1);
      expect(deps.knowledgeRetriever.searchHybrid).toHaveBeenCalledWith(
        expect.objectContaining({ query: "frete", queryEmbedding: [] }),
      );
      expect(first.sources[0]?.title).toBe("Envios e Embalagem");
    } finally {
      warnSpy.mockRestore();
    }
  });
});
