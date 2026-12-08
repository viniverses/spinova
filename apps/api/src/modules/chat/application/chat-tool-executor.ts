import {
  CHAT_TOOL_NAMES,
  formatCartToolResult,
  formatCatalogToolResult,
  formatHelpToolResult,
  formatOrdersToolResult,
  formatRecommendationsToolResult,
  formatValidationErrorToolResult,
  formatWishlistToolResult,
} from "../domain/chat-tools.ts";
import type {
  ChatRecommendedProduct,
  ChatSource,
  ChatToolCall,
  RetrievedKnowledgeChunk,
} from "../domain/chat.types.ts";
import type {
  ChatCatalogPort,
  ChatToolRegistryPort,
  ChatUserContextPort,
  EmbeddingPort,
  KnowledgeRetrieverPort,
} from "./chat.ports.ts";

export interface ChatToolExecutorDependencies {
  embedding: EmbeddingPort;
  knowledgeRetriever: KnowledgeRetrieverPort;
  userContext: ChatUserContextPort;
  catalog: ChatCatalogPort;
  toolRegistry: ChatToolRegistryPort;
  expectedEmbeddingDimensions?: number;
}

export interface ToolExecutionContext {
  userId: string;
  userMessage: string;
}

export interface ToolExecutionOutcome {
  content: string;
  products: ChatRecommendedProduct[];
  sources: ChatSource[];
}

const HELP_MIN_SIMILARITY = 0.45;
const HELP_MAX_CHUNKS_PER_TOPIC = 2;
const PRODUCT_MIN_SIMILARITY = 0.55;
const MAX_UI_PRODUCTS_PER_TOOL = 6;

const emptyOutcome = (payload: Record<string, unknown>): ToolExecutionOutcome => ({
  content: JSON.stringify(payload),
  products: [],
  sources: [],
});

const validationFailureOutcome = (
  toolName: string,
  issues: string[],
): ToolExecutionOutcome => ({
  content: formatValidationErrorToolResult(toolName, issues),
  products: [],
  sources: [],
});

const buildSources = (chunks: RetrievedKnowledgeChunk[]): ChatSource[] => {
  const seen = new Set<string>();
  const sources: ChatSource[] = [];

  for (const chunk of chunks) {
    const topicId = chunk.metadata.helpTopicId ?? chunk.sourceId;
    if (seen.has(topicId)) continue;
    seen.add(topicId);

    sources.push({
      id: `rag-${topicId}`,
      title: chunk.title.split(" — ")[0]?.trim() || chunk.title,
      domain: chunk.metadata.domain ?? "Base Spinova",
      helpTopicId: topicId,
    });
  }

  return sources;
};

export class ChatToolExecutor {
  constructor(private readonly deps: ChatToolExecutorDependencies) {}

  async execute(
    call: ChatToolCall,
    context: ToolExecutionContext,
    signal?: AbortSignal,
  ): Promise<ToolExecutionOutcome> {
    if (signal?.aborted) return emptyOutcome({ aborted: true });

    const { name: toolName, arguments: args } = call.function;

    if (call.parseError) {
      return validationFailureOutcome(toolName, [call.parseError]);
    }

    try {
      switch (toolName) {
        case CHAT_TOOL_NAMES.QUERY_CATALOG:
          return await this.executeQueryCatalog(args, signal);
        case CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS:
          return await this.executeRecommendations(args, context, signal);
        case CHAT_TOOL_NAMES.SEARCH_STORE_HELP:
          return await this.executeSearchHelp(args, context, signal);
        case CHAT_TOOL_NAMES.GET_MY_ORDERS:
          return await this.executeGetMyOrders(context);
        case CHAT_TOOL_NAMES.GET_MY_WISHLIST:
          return await this.executeGetMyWishlist(context);
        case CHAT_TOOL_NAMES.GET_MY_CART:
          return await this.executeGetMyCart(context);
        default:
          return emptyOutcome({ error: `Ferramenta desconhecida: ${toolName}` });
      }
    } catch (error) {
      if (signal?.aborted) return emptyOutcome({ aborted: true });
      console.warn(`[chat] Tool "${toolName}" failed`, error);
      return emptyOutcome({
        error: "Não foi possível consultar esses dados no momento.",
      });
    }
  }

  private async safeEmbed(text: string, signal?: AbortSignal): Promise<number[]> {
    try {
      const vectors = await this.deps.embedding.embed([text], signal);
      const vector = vectors[0] ?? [];
      if (vector.length === 0 || !vector.every(Number.isFinite)) {
        return [];
      }
      if (
        this.deps.expectedEmbeddingDimensions !== undefined &&
        vector.length !== this.deps.expectedEmbeddingDimensions
      ) {
        console.warn(
          `[chat] Embedding dimension mismatch: expected ${this.deps.expectedEmbeddingDimensions}, received ${vector.length}. Skipping vector search.`,
        );
        return [];
      }
      return vector;
    } catch (error) {
      if (!signal?.aborted) {
        console.warn("[chat] Embed failed; skipping vector search", error);
      }
      return [];
    }
  }

  private async hydrateProducts(ids: string[]): Promise<ChatRecommendedProduct[]> {
    if (ids.length === 0) return [];
    return this.deps.catalog.findByIds(ids).catch(() => []);
  }

  private async executeQueryCatalog(
    rawArgs: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ToolExecutionOutcome> {
    const parsed = this.deps.toolRegistry.parseQueryCatalogArgs(rawArgs);
    if (!parsed.ok) {
      return validationFailureOutcome(
        CHAT_TOOL_NAMES.QUERY_CATALOG,
        parsed.issues,
      );
    }

    const { query, filter, limit } = parsed.data;
    let products: ChatRecommendedProduct[];
    let totalMatching: number | undefined;
    let hasMore: boolean | undefined;
    let includedPriceTies: boolean | undefined;
    let usedVectorFallback = false;

    if (!query) {
      const result = await this.deps.catalog.findByFilters({ filter, limit });
      products = result.products;
      totalMatching = result.totalMatching;
      hasMore = result.hasMore;
      includedPriceTies = result.includedPriceTies;
    } else {
      const lexical = await this.deps.catalog.findByTextMatch(
        query,
        limit,
        filter,
      );
      products = lexical.products;
      totalMatching = lexical.totalMatching;
      hasMore = lexical.hasMore;
      includedPriceTies = lexical.includedPriceTies;

      if (products.length === 0 && !signal?.aborted) {
        const vector = await this.safeEmbed(query, signal);
        if (!signal?.aborted && vector.length > 0) {
          usedVectorFallback = true;
          products = await this.deps.catalog.searchByVector({
            queryEmbedding: vector,
            filter,
            minVectorSimilarity: PRODUCT_MIN_SIMILARITY,
            limit,
          });
          totalMatching = undefined;
          hasMore = undefined;
          includedPriceTies = undefined;
        }
      }
    }

    return {
      content: formatCatalogToolResult({
        products,
        query,
        totalMatching,
        hasMore,
        includedPriceTies,
        usedVectorFallback,
      }),
      products: products.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
      sources: [],
    };
  }

  private async executeRecommendations(
    rawArgs: Record<string, unknown>,
    context: ToolExecutionContext,
    signal?: AbortSignal,
  ): Promise<ToolExecutionOutcome> {
    const parsed = this.deps.toolRegistry.parseRecommendationsArgs(rawArgs);
    if (!parsed.ok) {
      return validationFailureOutcome(
        CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
        parsed.issues,
      );
    }

    const { genreOrMood, limit } = parsed.data;
    const userContext = await this.deps.userContext
      .getUserContext(context.userId)
      .catch(() => null);

    if (signal?.aborted) return emptyOutcome({ aborted: true });

    const excluded = new Set([
      ...(userContext?.purchasedProductIds ?? []),
      ...(userContext?.wishlist.map((i) => i.productId) ?? []),
      ...(userContext?.cart?.map((i) => i.productId) ?? []),
    ]);

    const collected: ChatRecommendedProduct[] = [];
    const appendUnique = (items: ChatRecommendedProduct[]) => {
      for (const item of items) {
        if (collected.length >= limit || excluded.has(item.id)) continue;
        excluded.add(item.id);
        collected.push(item);
      }
    };

    if (genreOrMood) {
      const lexical = await this.deps.catalog
        .findByTextMatch(
          genreOrMood,
          limit,
          { inStockOnly: true },
          [...excluded],
        )
        .catch(() => ({ products: [], totalMatching: 0, hasMore: false }));
      appendUnique(lexical.products);

      if (collected.length < limit && !signal?.aborted) {
        const vector = await this.safeEmbed(genreOrMood, signal);
        if (!signal?.aborted && vector.length > 0) {
          const vectorProducts = await this.deps.catalog
            .searchByVector({
              queryEmbedding: vector,
              filter: { inStockOnly: true },
              excludeProductIds: [...excluded],
              minVectorSimilarity: PRODUCT_MIN_SIMILARITY,
              limit: limit - collected.length,
            })
            .catch(() => []);
          appendUnique(vectorProducts);
        }
      }

      const matchedGenreOrMood = collected.length > 0;
      let usedCatalogFallback = false;

      if (!matchedGenreOrMood && !signal?.aborted) {
        const fallback = await this.deps.catalog.findRecommendations({
          excludeProductIds: [...excluded],
          preferredGenres: userContext?.preferredGenres ?? [],
          limit,
        });
        appendUnique(fallback);
        usedCatalogFallback = collected.length > 0;
      }

      return {
        content: formatRecommendationsToolResult({
          products: collected,
          userContext,
          requestedGenreOrMood: genreOrMood,
          matchedGenreOrMood,
          usedCatalogFallback,
        }),
        products: collected.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
        sources: [],
      };
    }

    const tasteSignals = userContext
      ? [
          ...userContext.purchasedArtists.slice(0, 5),
          ...userContext.wishlist.slice(0, 3).map((i) => i.artistName),
          ...userContext.preferredGenres.slice(0, 4),
        ]
      : [];

    if (tasteSignals.length > 0) {
      const embedText = `${context.userMessage}\nPerfil musical: ${[...new Set(tasteSignals)].join(", ")}`;
      const vector = await this.safeEmbed(embedText, signal);

      if (!signal?.aborted && vector.length > 0) {
        const vectorProducts = await this.deps.catalog
          .searchByVector({
            queryEmbedding: vector,
            filter: { inStockOnly: true },
            excludeProductIds: [...excluded],
            minVectorSimilarity: PRODUCT_MIN_SIMILARITY,
            limit,
          })
          .catch(() => []);
        appendUnique(vectorProducts);
      }
    }

    if (collected.length < limit && !signal?.aborted) {
      const extra = await this.deps.catalog.findRecommendations({
        excludeProductIds: [...excluded],
        preferredGenres: userContext?.preferredGenres ?? [],
        limit: limit - collected.length,
      });
      appendUnique(extra);
    }

    return {
      content: formatRecommendationsToolResult({
        products: collected,
        userContext,
      }),
      products: collected.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
      sources: [],
    };
  }

  private async executeSearchHelp(
    rawArgs: Record<string, unknown>,
    context: ToolExecutionContext,
    signal?: AbortSignal,
  ): Promise<ToolExecutionOutcome> {
    const parsed = this.deps.toolRegistry.parseSearchHelpArgs(
      rawArgs,
      context.userMessage,
    );
    if (!parsed.ok) {
      return validationFailureOutcome(
        CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
        parsed.issues,
      );
    }

    const { query } = parsed.data;
    const vector = await this.safeEmbed(query, signal);
    if (signal?.aborted) return emptyOutcome({ aborted: true });

    const chunks = await this.deps.knowledgeRetriever.searchHybrid({
      query,
      queryEmbedding: vector,
      sourceType: "help_topic",
      limit: 5,
      minSimilarity: HELP_MIN_SIMILARITY,
      maxPerSource: HELP_MAX_CHUNKS_PER_TOPIC,
    });

    return {
      content: formatHelpToolResult(chunks),
      products: [],
      sources: buildSources(chunks),
    };
  }

  private async executeGetMyOrders(
    context: ToolExecutionContext,
  ): Promise<ToolExecutionOutcome> {
    const { recentOrders } = await this.deps.userContext.getOrders(
      context.userId,
    );
    return {
      content: formatOrdersToolResult(recentOrders),
      products: [],
      sources: [],
    };
  }

  private async executeGetMyWishlist(
    context: ToolExecutionContext,
  ): Promise<ToolExecutionOutcome> {
    const wishlist = await this.deps.userContext.getWishlist(context.userId);
    const hydratedProducts = await this.hydrateProducts(
      wishlist.map((i) => i.productId),
    );

    return {
      content: formatWishlistToolResult({ wishlist, hydratedProducts }),
      products: hydratedProducts.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
      sources: [],
    };
  }

  private async executeGetMyCart(
    context: ToolExecutionContext,
  ): Promise<ToolExecutionOutcome> {
    const cart = await this.deps.userContext.getCart(context.userId);
    const hydratedProducts = await this.hydrateProducts(
      cart.map((i) => i.productId),
    );

    return {
      content: formatCartToolResult({ cart, hydratedProducts }),
      products: hydratedProducts.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
      sources: [],
    };
  }
}
