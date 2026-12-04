import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import {
  classifyChatIntent,
  isSmallTalkMessage,
  normalizeChatText,
  type ChatIntent,
} from "../../domain/chat-intent.ts";
import { buildCuratorMessages } from "../../domain/prompt-builder.ts";
import type {
  ChatRecommendedProduct,
  ChatSource,
  ChatStreamEvent,
  ChatUserContext,
  RetrievedKnowledgeChunk,
  SendChatMessageInput,
} from "../../domain/chat.types.ts";
import type {
  ChatCatalogPort,
  ChatUserContextPort,
  EmbeddingPort,
  IntentRouterPort,
  KnowledgeRetrieverPort,
  LlmChatPort,
} from "../chat.ports.ts";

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
  intentRouter?: IntentRouterPort;
}

const HELP_MIN_SIMILARITY = 0.45;
const HELP_HIGH_CONFIDENCE_SIMILARITY = 0.65;
const HELP_MAX_CHUNKS_PER_TOPIC = 2;
const PRODUCT_MIN_SIMILARITY = 0.55;
const HELP_DOMINANCE_MARGIN = 0.03;
const MAX_RECOMMENDED_PRODUCTS = 4;

const EMPTY_USER_CONTEXT: ChatUserContext = {
  recentOrders: [],
  purchasedProductIds: [],
  purchasedArtists: [],
  preferredGenres: [],
  wishlist: [],
  cart: [],
};

const buildEmbeddingQuery = (
  message: string,
  effectiveQuery: string,
  useTasteProfile: boolean,
  userContext: ChatUserContext | null,
): string => {
  if (useTasteProfile && userContext) {
    const tasteSignals = [
      ...userContext.purchasedArtists.slice(0, 5),
      ...userContext.wishlist.slice(0, 3).map((item) => item.artistName),
      ...userContext.preferredGenres.slice(0, 4),
    ];
    if (tasteSignals.length > 0) {
      return `search_query: ${message}\nPerfil musical: ${[...new Set(tasteSignals)].join(", ")}`;
    }
  }

  return `search_query: ${effectiveQuery}`;
};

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

export class StreamChatMessageUseCase implements StreamChatMessage {
  constructor(private readonly deps: StreamChatMessageDependencies) {}

  async *execute(
    input: SendChatMessageInput,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatStreamEvent, void, unknown> {
    if (signal?.aborted) return;

    const startedAt = Date.now();
    const trimmedMessage = input.message.trim();
    const normalizedMessage = normalizeChatText(trimmedMessage);

    // Fast-path: obvious small-talk skips the LLM router and all RAG/DB work
    if (isSmallTalkMessage(normalizedMessage)) {
      yield* this.streamDirectReply(input, [], [], null, signal, {
        startedAt,
        embedMs: 0,
        retrievalMs: 0,
      });
      return;
    }

    const routedIntent = this.deps.intentRouter
      ? await this.deps.intentRouter.route(input.message, input.history, signal)
      : null;

    if (signal?.aborted) return;

    const intent =
      routedIntent ?? classifyChatIntent(input.message, input.history);

    if (intent.isSmallTalk) {
      yield* this.streamDirectReply(input, [], [], null, signal, {
        startedAt,
        embedMs: 0,
        retrievalMs: 0,
      });
      return;
    }

    yield {
      type: "activity",
      activity: {
        id: "step-retrieve",
        type: "step",
        label: intent.needsUserContext
          ? "Consultando base Spinova e seu histórico..."
          : "Consultando base Spinova...",
        status: "active",
      },
    };

    const [userContext, lexicalMatches, filteredMatches] = await Promise.all([
      intent.needsUserContext
        ? this.loadUserDataForIntent(input.userId, intent).catch((error) => {
            console.warn("[chat] Failed to load user context", error);
            return null;
          })
        : Promise.resolve(null),
      intent.skipCatalogSearch
        ? Promise.resolve([])
        : this.deps.catalog
            .findByTextMatch(intent.effectiveQuery, MAX_RECOMMENDED_PRODUCTS)
            .catch((error) => {
              console.warn("[chat] Failed to run lexical catalog match", error);
              return [];
            }),
      intent.catalogFilter && this.deps.catalog.findByFilters
        ? this.deps.catalog
            .findByFilters({
              filter: intent.catalogFilter,
              limit: MAX_RECOMMENDED_PRODUCTS,
            })
            .catch((error) => {
              console.warn(
                "[chat] Failed to run structured catalog filter",
                error,
              );
              return [];
            })
        : Promise.resolve([]),
    ]);

    if (signal?.aborted) return;

    const useTasteProfile =
      intent.wantsRecommendations &&
      (intent.isPersonalizedRec ||
        (lexicalMatches.length === 0 && filteredMatches.length === 0));

    const useHybridSearch =
      Boolean(this.deps.catalog.searchHybrid) &&
      !intent.skipCatalogSearch &&
      intent.catalogFilter !== null &&
      lexicalMatches.length === 0;

    const skipProductVector =
      intent.skipCatalogSearch ||
      (!useHybridSearch && filteredMatches.length > 0) ||
      (!intent.wantsRecommendations && lexicalMatches.length > 0);
    const needsVectorSearch = !intent.skipHelp || !skipProductVector;

    const embedStartedAt = Date.now();
    const embeddings = needsVectorSearch
      ? await this.deps.embedding
          .embed(
            [
              buildEmbeddingQuery(
                intent.trimmedMessage,
                intent.effectiveQuery,
                useTasteProfile,
                userContext,
              ),
            ],
            signal,
          )
          .catch((error) => {
            if (signal?.aborted) return [];
            console.warn(
              "[chat] Failed to embed query; continuing without vector retrieval",
              error,
            );
            return [];
          })
      : [];
    const embedMs = needsVectorSearch ? Date.now() - embedStartedAt : 0;

    if (signal?.aborted) return;

    const retrievalStartedAt = Date.now();
    const [{ helpChunks, productChunks }, hybridMatches] = await Promise.all([
      this.retrieveKnowledge(embeddings[0] ?? [], {
        wantsRecommendations: intent.wantsRecommendations,
        preserveHelp: intent.wantsPolicy,
        skipProducts: skipProductVector || useHybridSearch,
        skipHelp: intent.skipHelp,
      }),
      useHybridSearch && this.deps.catalog.searchHybrid
        ? this.deps.catalog
            .searchHybrid({
              query: intent.effectiveQuery,
              queryEmbedding: embeddings[0] ?? [],
              filter: intent.catalogFilter,
              excludeProductIds: intent.wantsRecommendations
                ? (userContext?.purchasedProductIds ?? [])
                : [],
              minVectorSimilarity: PRODUCT_MIN_SIMILARITY,
              limit: MAX_RECOMMENDED_PRODUCTS,
            })
            .catch((error) => {
              console.warn("[chat] Failed to run hybrid catalog search", error);
              return [];
            })
        : Promise.resolve([]),
    ]);
    const retrievalMs = Date.now() - retrievalStartedAt;

    if (signal?.aborted) return;

    if (intent.needsUserContext && userContext !== null) {
      yield {
        type: "activity",
        activity: {
          id: "step-user-context",
          type: "step",
          label: intent.wantsOrders
            ? "Pedidos recentes verificados"
            : intent.wantsWishlist
              ? "Lista de desejos consultada"
              : intent.wantsCart
                ? "Carrinho consultado"
                : "Histórico de compras analisado",
          status: "complete",
        },
      };
    }

    const {
      products: recommendedProducts,
      isRecommendationFallback,
    } = await this.resolveRecommendedProducts({
      lexicalMatches,
      filteredMatches: hybridMatches.length > 0 ? hybridMatches : filteredMatches,
      productChunks,
      userContext,
      wantsRecommendations: intent.wantsRecommendations,
      wantsPolicy: intent.wantsPolicy,
      isOrderOnly: intent.isOrderOnly,
      isWishlistOnly: intent.isWishlistOnly,
      isCartOnly: intent.isCartOnly,
      useTasteProfile,
    });

    if (signal?.aborted) return;

    const sources = buildSources(helpChunks);

    if (sources.length > 0 || recommendedProducts.length > 0) {
      yield {
        type: "activity",
        activity: {
          id: "rag-search",
          type: "search",
          query: intent.trimmedMessage,
          results: [
            ...sources.map((s) => ({
              id: s.id,
              title: s.title,
              domain: s.domain,
            })),
            ...recommendedProducts.slice(0, 3).map((p) => ({
              id: `prod-${p.id}`,
              title: `${p.title} — ${p.artist.name}`,
              domain: "Catálogo Spinova",
            })),
          ],
        },
      };
    }

    if (sources.length > 0) yield { type: "sources", sources };
    if (recommendedProducts.length > 0) {
      yield { type: "products", products: recommendedProducts };
    }

    yield* this.streamDirectReply(
      input,
      helpChunks,
      recommendedProducts,
      userContext,
      signal,
      { startedAt, embedMs, retrievalMs },
      isRecommendationFallback,
    );
  }

  private async loadUserDataForIntent(
    userId: string,
    intent: ChatIntent,
  ): Promise<ChatUserContext> {
    if (
      intent.isOrderOnly &&
      this.deps.userContext.getOrders
    ) {
      const orders = await this.deps.userContext.getOrders(userId);
      return { ...EMPTY_USER_CONTEXT, ...orders };
    }

    if (
      intent.isWishlistOnly &&
      this.deps.userContext.getWishlist
    ) {
      const wishlist = await this.deps.userContext.getWishlist(userId);
      return { ...EMPTY_USER_CONTEXT, wishlist };
    }

    if (
      intent.isCartOnly &&
      this.deps.userContext.getCart
    ) {
      const cart = await this.deps.userContext.getCart(userId);
      return { ...EMPTY_USER_CONTEXT, cart };
    }

    return this.deps.userContext.getUserContext(userId);
  }

  private async *streamDirectReply(
    input: SendChatMessageInput,
    helpChunks: RetrievedKnowledgeChunk[],
    recommendedProducts: ChatRecommendedProduct[],
    userContext: ChatUserContext | null,
    signal: AbortSignal | undefined,
    timing: { startedAt: number; embedMs: number; retrievalMs: number },
    isRecommendationFallback = false,
  ): AsyncGenerator<ChatStreamEvent, void, unknown> {
    const llmMessages = buildCuratorMessages({
      message: input.message,
      history: input.history,
      helpChunks,
      recommendedProducts,
      userContext,
      isRecommendationFallback,
    });

    const llmStartedAt = Date.now();
    let ttftMs: number | null = null;
    let emittedText = false;

    for await (const chunk of this.deps.llmChat.streamChat(llmMessages, signal)) {
      if (signal?.aborted) return;
      if (chunk.length > 0) {
        if (ttftMs === null) ttftMs = Date.now() - llmStartedAt;
        if (chunk.trim().length > 0) emittedText = true;
        yield { type: "delta", content: chunk };
      }
    }

    if (signal?.aborted) return;

    if (!emittedText) {
      throw new ChatServiceUnavailableError(
        "O assistente não conseguiu gerar uma resposta agora. Tente novamente em instantes.",
      );
    }

    if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
      console.info("[chat] Completed stream", {
        embedMs: timing.embedMs,
        retrievalMs: timing.retrievalMs,
        ttftMs,
        totalMs: Date.now() - timing.startedAt,
        helpChunks: helpChunks.length,
        products: recommendedProducts.length,
      });
    }

    yield { type: "done" };
  }

  private async retrieveKnowledge(
    queryEmbedding: number[],
    options: {
      wantsRecommendations: boolean;
      preserveHelp: boolean;
      skipProducts: boolean;
      skipHelp: boolean;
    },
  ): Promise<{
    helpChunks: RetrievedKnowledgeChunk[];
    productChunks: RetrievedKnowledgeChunk[];
  }> {
    if (queryEmbedding.length === 0) {
      return { helpChunks: [], productChunks: [] };
    }

    const [rawHelpChunks, rawProductChunks] = await Promise.all([
      options.skipHelp
        ? Promise.resolve([])
        : this.deps.knowledgeRetriever
            .searchSimilar(queryEmbedding, {
              sourceType: "help_topic",
              limit: 5,
              minSimilarity: HELP_MIN_SIMILARITY,
              maxPerSource: HELP_MAX_CHUNKS_PER_TOPIC,
            })
            .catch((error) => {
              console.warn(
                "[chat] Failed to retrieve help knowledge chunks",
                error,
              );
              return [];
            }),
      options.skipProducts
        ? Promise.resolve([])
        : this.deps.knowledgeRetriever
            .searchSimilar(queryEmbedding, {
              sourceType: "product",
              limit: 6,
              minSimilarity: PRODUCT_MIN_SIMILARITY,
            })
            .catch((error) => {
              console.warn(
                "[chat] Failed to retrieve product knowledge chunks",
                error,
              );
              return [];
            }),
    ]);

    const topHelp = rawHelpChunks[0]?.similarity ?? 0;
    const topProduct = rawProductChunks[0]?.similarity ?? 0;

    if (
      !options.wantsRecommendations &&
      topHelp > 0 &&
      topHelp >= topProduct + HELP_DOMINANCE_MARGIN
    ) {
      return { helpChunks: rawHelpChunks, productChunks: [] };
    }

    if (
      !options.preserveHelp &&
      topHelp < HELP_HIGH_CONFIDENCE_SIMILARITY &&
      topProduct > 0 &&
      topProduct >= topHelp + HELP_DOMINANCE_MARGIN
    ) {
      return { helpChunks: [], productChunks: rawProductChunks };
    }

    return { helpChunks: rawHelpChunks, productChunks: rawProductChunks };
  }

  private async resolveRecommendedProducts(input: {
    lexicalMatches: ChatRecommendedProduct[];
    filteredMatches: ChatRecommendedProduct[];
    productChunks: RetrievedKnowledgeChunk[];
    userContext: ChatUserContext | null;
    wantsRecommendations: boolean;
    wantsPolicy: boolean;
    isOrderOnly: boolean;
    isWishlistOnly: boolean;
    isCartOnly: boolean;
    useTasteProfile: boolean;
  }): Promise<{
    products: ChatRecommendedProduct[];
    isRecommendationFallback: boolean;
  }> {
    const {
      lexicalMatches,
      filteredMatches,
      productChunks,
      userContext,
      wantsRecommendations,
      wantsPolicy,
      isOrderOnly,
      isWishlistOnly,
      isCartOnly,
      useTasteProfile,
    } = input;

    if (isOrderOnly) {
      return { products: [], isRecommendationFallback: false };
    }

    if (isWishlistOnly) {
      const wishlistIds = (userContext?.wishlist ?? [])
        .map((item) => item.productId)
        .slice(0, MAX_RECOMMENDED_PRODUCTS);
      if (wishlistIds.length === 0) {
        return { products: [], isRecommendationFallback: false };
      }
      const products = await this.deps.catalog
        .findByIds(wishlistIds)
        .catch((error) => {
          console.warn("[chat] Failed to hydrate wishlist products", error);
          return [];
        });
      return { products, isRecommendationFallback: false };
    }

    if (isCartOnly) {
      const cartIds = (userContext?.cart ?? [])
        .map((item) => item.productId)
        .slice(0, MAX_RECOMMENDED_PRODUCTS);
      if (cartIds.length === 0) {
        return { products: [], isRecommendationFallback: false };
      }
      const products = await this.deps.catalog
        .findByIds(cartIds)
        .catch((error) => {
          console.warn("[chat] Failed to hydrate cart products", error);
          return [];
        });
      return { products, isRecommendationFallback: false };
    }

    if (!wantsRecommendations && filteredMatches.length > 0) {
      return {
        products: filteredMatches.slice(0, MAX_RECOMMENDED_PRODUCTS),
        isRecommendationFallback: false,
      };
    }

    if (!wantsRecommendations && lexicalMatches.length > 0) {
      return {
        products: lexicalMatches.slice(
          0,
          wantsPolicy ? 1 : MAX_RECOMMENDED_PRODUCTS,
        ),
        isRecommendationFallback: false,
      };
    }

    const effectiveContext = userContext ?? EMPTY_USER_CONTEXT;
    const owned = new Set(effectiveContext.purchasedProductIds);
    const seenIds = new Set<string>();
    const combined: ChatRecommendedProduct[] = [];

    for (const product of [...filteredMatches, ...lexicalMatches]) {
      if (seenIds.has(product.id)) continue;
      if (wantsRecommendations && owned.has(product.id)) continue;
      seenIds.add(product.id);
      combined.push(product);
    }

    const vectorIds = [
      ...new Set(
        productChunks
          .map((c) => c.metadata.productId ?? c.sourceId)
          .filter((id) => Boolean(id) && !seenIds.has(id)),
      ),
    ];

    if (vectorIds.length > 0) {
      const hydrated = await this.deps.catalog
        .findByIds(vectorIds)
        .catch((error) => {
          console.warn("[chat] Failed to hydrate vector products", error);
          return [];
        });
      const filtered = wantsRecommendations
        ? hydrated.filter((p) => !owned.has(p.id))
        : hydrated;

      const prioritized = [...filtered].sort((a, b) =>
        a.inStock === b.inStock ? 0 : a.inStock ? -1 : 1,
      );

      for (const product of prioritized) {
        if (seenIds.has(product.id)) continue;
        seenIds.add(product.id);
        combined.push(product);
      }
    }

    let recommended = combined.slice(0, MAX_RECOMMENDED_PRODUCTS);
    let isRecommendationFallback = false;

    if (
      wantsRecommendations &&
      recommended.length < MAX_RECOMMENDED_PRODUCTS &&
      (useTasteProfile || recommended.length === 0)
    ) {
      const excludeProductIds = [
        ...new Set([
          ...effectiveContext.purchasedProductIds,
          ...effectiveContext.wishlist.map((item) => item.productId),
          ...(effectiveContext.cart ?? []).map((item) => item.productId),
          ...recommended.map((p) => p.id),
        ]),
      ];

      const extra = await this.deps.catalog
        .findRecommendations({
          excludeProductIds,
          preferredGenres: useTasteProfile
            ? effectiveContext.preferredGenres
            : [],
          limit: MAX_RECOMMENDED_PRODUCTS - recommended.length,
        })
        .catch((error) => {
          console.warn("[chat] Failed to load fallback recommendations", error);
          return [];
        });

      if (
        combined.length === 0 &&
        extra.length > 0 &&
        !(useTasteProfile && effectiveContext.preferredGenres.length > 0)
      ) {
        isRecommendationFallback = true;
      }

      recommended = [...recommended, ...extra].slice(
        0,
        MAX_RECOMMENDED_PRODUCTS,
      );
    }

    return { products: recommended, isRecommendationFallback };
  }
}
