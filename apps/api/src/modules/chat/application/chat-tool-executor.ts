import { extractLexicalSearchTerms } from "../domain/catalog-lexical-search.ts";
import {
  CHAT_TOOL_NAMES,
  formatCartToolResult,
  formatCatalogToolResult,
  formatHelpToolResult,
  formatOrdersToolResult,
  formatRecommendationsToolResult,
  formatWishlistToolResult,
  parseQueryCatalogArgs,
  parseRecommendationsArgs,
  parseSearchHelpArgs,
} from "../domain/chat-tools.ts";
import type {
  ChatRecommendedProduct,
  ChatSource,
  ChatToolCall,
  ChatUserContext,
  RetrievedKnowledgeChunk,
} from "../domain/chat.types.ts";
import type {
  ChatCatalogPort,
  ChatUserContextPort,
  EmbeddingPort,
  KnowledgeRetrieverPort,
} from "./chat.ports.ts";

export interface ChatToolExecutorDependencies {
  embedding: EmbeddingPort;
  knowledgeRetriever: KnowledgeRetrieverPort;
  userContext: ChatUserContextPort;
  catalog: ChatCatalogPort;
}

export interface ToolExecutionContext {
  userId: string;
  userMessage: string;
}

export type ToolExecutionStatus = "ok" | "empty" | "error" | "aborted";

export interface ToolExecutionOutcome {
  toolName: string;
  content: string;
  products: ChatRecommendedProduct[];
  sources: ChatSource[];
  embedMs: number;
  retrievalMs: number;
  status: ToolExecutionStatus;
  resultCount: number;
  errorMessage?: string;
}

const HELP_MIN_SIMILARITY = 0.45;
const HELP_MAX_CHUNKS_PER_TOPIC = 2;
const PRODUCT_MIN_SIMILARITY = 0.55;
const MAX_UI_PRODUCTS_PER_TOOL = 4;

const buildSources = (chunks: RetrievedKnowledgeChunk[]): ChatSource[] => {
  const seen = new Set<string>();
  const sources: ChatSource[] = [];

  for (const chunk of chunks) {
    const topicId = chunk.metadata.helpTopicId ?? chunk.sourceId;
    if (seen.has(topicId)) continue;
    seen.add(topicId);

    const cleanTitle = chunk.title.split(" — ")[0]?.trim() || chunk.title;

    sources.push({
      id: `rag-${topicId}`,
      title: cleanTitle,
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
    const toolName = call.function.name;
    const args = call.function.arguments;

    try {
      switch (toolName) {
        case CHAT_TOOL_NAMES.QUERY_CATALOG:
          return await this.executeQueryCatalog(args, signal);
        case CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS:
          return await this.executePersonalizedRecommendations(
            args,
            context,
            signal,
          );
        case CHAT_TOOL_NAMES.SEARCH_STORE_HELP:
          return await this.executeSearchStoreHelp(args, context, signal);
        case CHAT_TOOL_NAMES.GET_MY_ORDERS:
          return await this.executeGetMyOrders(context);
        case CHAT_TOOL_NAMES.GET_MY_WISHLIST:
          return await this.executeGetMyWishlist(context);
        case CHAT_TOOL_NAMES.GET_MY_CART:
          return await this.executeGetMyCart(context);
        default:
          return {
            toolName,
            content: JSON.stringify({
              error: `Ferramenta desconhecida: ${toolName}`,
            }),
            products: [],
            sources: [],
            embedMs: 0,
            retrievalMs: 0,
            status: "error",
            resultCount: 0,
            errorMessage: `Unknown tool: ${toolName}`,
          };
      }
    } catch (error) {
      if (signal?.aborted) {
        return {
          toolName,
          content: JSON.stringify({ aborted: true }),
          products: [],
          sources: [],
          embedMs: 0,
          retrievalMs: 0,
          status: "aborted",
          resultCount: 0,
        };
      }
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      console.warn(`[chat] Tool "${toolName}" failed`, error);
      return {
        toolName,
        content: JSON.stringify({
          error:
            "Não foi possível consultar esses dados no momento. Informe o cliente com transparência.",
        }),
        products: [],
        sources: [],
        embedMs: 0,
        retrievalMs: 0,
        status: "error",
        resultCount: 0,
        errorMessage,
      };
    }
  }

  private async safeEmbed(
    text: string,
    signal?: AbortSignal,
  ): Promise<{ vector: number[]; embedMs: number }> {
    const startedAt = Date.now();
    try {
      const vectors = await this.deps.embedding.embed([text], signal);
      return {
        vector: vectors[0] ?? [],
        embedMs: Date.now() - startedAt,
      };
    } catch (error) {
      if (!signal?.aborted) {
        console.warn(
          "[chat] Failed to embed query; continuing without vector retrieval",
          error,
        );
      }
      return {
        vector: [],
        embedMs: Date.now() - startedAt,
      };
    }
  }

  private async executeQueryCatalog(
    rawArgs: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ToolExecutionOutcome> {
    const { query, filter, limit } = parseQueryCatalogArgs(rawArgs);
    const hasLexicalTerms = Boolean(
      query && extractLexicalSearchTerms(query).terms.length > 0,
    );

    let embedMs = 0;
    const retrievalStartedAt = Date.now();
    let products: ChatRecommendedProduct[] = [];
    let usedVectorFallback = false;

    if (!hasLexicalTerms) {
      // Pure catalog browse / sort / filter (e.g. cheapest, most expensive, new releases, on sale).
      // Never run vector search here so SQL ordering (price ASC/DESC, release_desc) is exact.
      products = await this.deps.catalog.findByFilters({
        filter,
        limit,
      });
    } else {
      products = await this.deps.catalog.findByTextMatch(query!, limit, filter);

      if (products.length === 0 && !signal?.aborted) {
        const embedded = await this.safeEmbed(`search_query: ${query!}`, signal);
        embedMs = embedded.embedMs;

        if (!signal?.aborted && embedded.vector.length > 0) {
          usedVectorFallback = true;
          products = await this.deps.catalog.searchHybrid({
            query: query!,
            queryEmbedding: embedded.vector,
            filter,
            minVectorSimilarity: PRODUCT_MIN_SIMILARITY,
            limit,
          });
        }
      }
    }

    const retrievalMs = Date.now() - retrievalStartedAt - embedMs;

    return {
      toolName: CHAT_TOOL_NAMES.QUERY_CATALOG,
      content: formatCatalogToolResult({
        products,
        sortBy: filter.sortBy,
        query: hasLexicalTerms ? query : undefined,
        filter,
        usedVectorFallback,
      }),
      products: products.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
      sources: [],
      embedMs,
      retrievalMs: Math.max(0, retrievalMs),
      status: products.length > 0 ? "ok" : "empty",
      resultCount: products.length,
    };
  }

  private async executePersonalizedRecommendations(
    rawArgs: Record<string, unknown>,
    context: ToolExecutionContext,
    signal?: AbortSignal,
  ): Promise<ToolExecutionOutcome> {
    const { genreOrMood, limit } = parseRecommendationsArgs(rawArgs);
    const retrievalStartedAt = Date.now();
    let embedMs = 0;

    const userContext: ChatUserContext | null = await this.deps.userContext
      .getUserContext(context.userId)
      .catch((error) => {
        console.warn("[chat] Failed to load user context for recommendations", error);
        return null;
      });

    if (signal?.aborted) {
      return {
        toolName: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
        content: JSON.stringify({ aborted: true }),
        products: [],
        sources: [],
        embedMs: 0,
        retrievalMs: 0,
        status: "aborted",
        resultCount: 0,
      };
    }

    const excludeProductIds = [
      ...new Set([
        ...(userContext?.purchasedProductIds ?? []),
        ...(userContext?.wishlist.map((item) => item.productId) ?? []),
        ...(userContext?.cart?.map((item) => item.productId) ?? []),
      ]),
    ];
    const excludeSet = new Set(excludeProductIds);

    const tasteSignals = userContext
      ? [
          ...userContext.purchasedArtists.slice(0, 5),
          ...userContext.wishlist.slice(0, 3).map((item) => item.artistName),
          ...userContext.preferredGenres.slice(0, 4),
        ]
      : [];

    const collected: ChatRecommendedProduct[] = [];
    const seenIds = new Set<string>(excludeProductIds);

    if (genreOrMood || tasteSignals.length > 0) {
      const embedText =
        tasteSignals.length > 0
          ? `search_query: ${genreOrMood ?? context.userMessage}\nPerfil musical: ${[...new Set(tasteSignals)].join(", ")}`
          : `search_query: ${genreOrMood!}`;

      const embedded = await this.safeEmbed(embedText, signal);
      embedMs = embedded.embedMs;

      if (!signal?.aborted && embedded.vector.length > 0) {
        const chunks = await this.deps.knowledgeRetriever
          .searchSimilar(embedded.vector, {
            sourceType: "product",
            limit: 6,
            minSimilarity: PRODUCT_MIN_SIMILARITY,
          })
          .catch((error) => {
            console.warn(
              "[chat] Failed to retrieve product chunks for recommendations",
              error,
            );
            return [];
          });

        const candidateIds = [
          ...new Set(
            chunks
              .map((chunk) => chunk.metadata.productId ?? chunk.sourceId)
              .filter((id) => Boolean(id) && !excludeSet.has(id)),
          ),
        ];

        if (candidateIds.length > 0) {
          const hydrated = await this.deps.catalog.findByIds(candidateIds);
          for (const product of hydrated) {
            if (collected.length >= limit) break;
            if (!product.inStock || seenIds.has(product.id)) continue;
            seenIds.add(product.id);
            collected.push(product);
          }
        }
      }
    }

    let isGeneralFallback = false;
    if (collected.length < limit && !signal?.aborted) {
      const extra = await this.deps.catalog.findRecommendations({
        excludeProductIds: [...seenIds],
        preferredGenres: userContext?.preferredGenres ?? [],
        limit: limit - collected.length,
      });

      if (
        collected.length === 0 &&
        extra.length > 0 &&
        (userContext?.preferredGenres.length ?? 0) === 0
      ) {
        isGeneralFallback = true;
      }

      for (const product of extra) {
        if (collected.length >= limit) break;
        if (seenIds.has(product.id)) continue;
        seenIds.add(product.id);
        collected.push(product);
      }
    }

    const retrievalMs = Math.max(0, Date.now() - retrievalStartedAt - embedMs);

    return {
      toolName: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
      content: formatRecommendationsToolResult({
        products: collected,
        userContext,
        isGeneralFallback,
      }),
      products: collected.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
      sources: [],
      embedMs,
      retrievalMs,
      status: collected.length > 0 ? "ok" : "empty",
      resultCount: collected.length,
    };
  }

  private async executeSearchStoreHelp(
    rawArgs: Record<string, unknown>,
    context: ToolExecutionContext,
    signal?: AbortSignal,
  ): Promise<ToolExecutionOutcome> {
    const { query } = parseSearchHelpArgs(rawArgs, context.userMessage);
    const embedded = await this.safeEmbed(`search_query: ${query}`, signal);

    if (signal?.aborted) {
      return {
        toolName: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
        content: JSON.stringify({ aborted: true }),
        products: [],
        sources: [],
        embedMs: embedded.embedMs,
        retrievalMs: 0,
        status: "aborted",
        resultCount: 0,
      };
    }

    const retrievalStartedAt = Date.now();
    const chunks = await this.deps.knowledgeRetriever.searchHybrid({
      query,
      queryEmbedding: embedded.vector,
      sourceType: "help_topic",
      limit: 5,
      minSimilarity: HELP_MIN_SIMILARITY,
      maxPerSource: HELP_MAX_CHUNKS_PER_TOPIC,
    });
    const retrievalMs = Date.now() - retrievalStartedAt;

    return {
      toolName: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
      content: formatHelpToolResult(chunks),
      products: [],
      sources: buildSources(chunks),
      embedMs: embedded.embedMs,
      retrievalMs,
      status: chunks.length > 0 ? "ok" : "empty",
      resultCount: chunks.length,
    };
  }

  private async executeGetMyOrders(
    context: ToolExecutionContext,
  ): Promise<ToolExecutionOutcome> {
    const retrievalStartedAt = Date.now();
    const orderData = await this.deps.userContext.getOrders(context.userId);
    const retrievalMs = Date.now() - retrievalStartedAt;

    return {
      toolName: CHAT_TOOL_NAMES.GET_MY_ORDERS,
      content: formatOrdersToolResult(orderData.recentOrders),
      products: [],
      sources: [],
      embedMs: 0,
      retrievalMs,
      status: orderData.recentOrders.length > 0 ? "ok" : "empty",
      resultCount: orderData.recentOrders.length,
    };
  }

  private async executeGetMyWishlist(
    context: ToolExecutionContext,
  ): Promise<ToolExecutionOutcome> {
    const retrievalStartedAt = Date.now();
    const wishlist = await this.deps.userContext.getWishlist(context.userId);
    const productIds = wishlist.map((item) => item.productId);
    const hydratedProducts =
      productIds.length > 0
        ? await this.deps.catalog.findByIds(productIds).catch((error) => {
            console.warn("[chat] Failed to hydrate wishlist products", error);
            return [];
          })
        : [];
    const retrievalMs = Date.now() - retrievalStartedAt;

    return {
      toolName: CHAT_TOOL_NAMES.GET_MY_WISHLIST,
      content: formatWishlistToolResult({ wishlist, hydratedProducts }),
      products: hydratedProducts.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
      sources: [],
      embedMs: 0,
      retrievalMs,
      status: wishlist.length > 0 ? "ok" : "empty",
      resultCount: wishlist.length,
    };
  }

  private async executeGetMyCart(
    context: ToolExecutionContext,
  ): Promise<ToolExecutionOutcome> {
    const retrievalStartedAt = Date.now();
    const cart = await this.deps.userContext.getCart(context.userId);
    const productIds = cart.map((item) => item.productId);
    const hydratedProducts =
      productIds.length > 0
        ? await this.deps.catalog.findByIds(productIds).catch((error) => {
            console.warn("[chat] Failed to hydrate cart products", error);
            return [];
          })
        : [];
    const retrievalMs = Date.now() - retrievalStartedAt;

    return {
      toolName: CHAT_TOOL_NAMES.GET_MY_CART,
      content: formatCartToolResult({ cart, hydratedProducts }),
      products: hydratedProducts.slice(0, MAX_UI_PRODUCTS_PER_TOOL),
      sources: [],
      embedMs: 0,
      retrievalMs,
      status: cart.length > 0 ? "ok" : "empty",
      resultCount: cart.length,
    };
  }
}
