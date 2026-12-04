import type {
  CatalogStructuredFilter,
  ChatCartItemSummary,
  ChatLlmStreamChunk,
  ChatLlmTurnOptions,
  ChatOrderSummary,
  ChatRecommendedProduct,
  ChatUserContext,
  KnowledgeSourceType,
  LlmMessage,
  RetrievedKnowledgeChunk,
} from "../domain/chat.types.ts";

export interface LlmChatPort {
  streamChatTurn(
    messages: LlmMessage[],
    options?: ChatLlmTurnOptions,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatLlmStreamChunk, void, unknown>;
}

export interface EmbeddingPort {
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

export interface KnowledgeSearchOptions {
  sourceType: KnowledgeSourceType;
  limit: number;
  minSimilarity?: number;
  maxPerSource?: number;
}

export interface HybridKnowledgeSearchInput extends KnowledgeSearchOptions {
  query: string;
  queryEmbedding?: number[];
}

export interface KnowledgeRetrieverPort {
  searchSimilar(
    embedding: number[],
    options: KnowledgeSearchOptions,
  ): Promise<RetrievedKnowledgeChunk[]>;
  searchHybrid(
    input: HybridKnowledgeSearchInput,
  ): Promise<RetrievedKnowledgeChunk[]>;
}

export interface ChatUserContextPort {
  getUserContext(userId: string): Promise<ChatUserContext>;
  getOrders(userId: string): Promise<{
    recentOrders: ChatOrderSummary[];
    purchasedProductIds: string[];
    purchasedArtists: string[];
    preferredGenres: string[];
  }>;
  getWishlist(userId: string): Promise<ChatUserContext["wishlist"]>;
  getCart(userId: string): Promise<ChatCartItemSummary[]>;
}

export interface FindRecommendationsInput {
  excludeProductIds: string[];
  preferredGenres: string[];
  limit: number;
}

export interface FindByFiltersInput {
  filter: CatalogStructuredFilter;
  excludeProductIds?: string[];
  limit: number;
}

export interface HybridCatalogSearchInput {
  query: string;
  queryEmbedding?: number[];
  filter?: CatalogStructuredFilter | null;
  excludeProductIds?: string[];
  minVectorSimilarity?: number;
  limit: number;
}

export interface ChatCatalogPort {
  findByIds(productIds: string[]): Promise<ChatRecommendedProduct[]>;
  findByTextMatch(
    query: string,
    limit: number,
    filter?: CatalogStructuredFilter | null,
  ): Promise<ChatRecommendedProduct[]>;
  findByFilters(
    input: FindByFiltersInput,
  ): Promise<ChatRecommendedProduct[]>;
  searchHybrid(
    input: HybridCatalogSearchInput,
  ): Promise<ChatRecommendedProduct[]>;
  findRecommendations(
    input: FindRecommendationsInput,
  ): Promise<ChatRecommendedProduct[]>;
}
