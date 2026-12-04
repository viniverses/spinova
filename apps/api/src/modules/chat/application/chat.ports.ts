import type { ChatIntent } from "../domain/chat-intent.ts";
import type {
  CatalogStructuredFilter,
  ChatCartItemSummary,
  ChatHistoryMessage,
  ChatOrderSummary,
  ChatRecommendedProduct,
  ChatUserContext,
  KnowledgeSourceType,
  LlmMessage,
  RetrievedKnowledgeChunk,
} from "../domain/chat.types.ts";

export interface LlmChatPort {
  streamChat(
    messages: LlmMessage[],
    signal?: AbortSignal,
  ): AsyncGenerator<string, void, unknown>;
}

export interface EmbeddingPort {
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

export interface IntentRouterPort {
  route(
    message: string,
    history: ChatHistoryMessage[],
    signal?: AbortSignal,
  ): Promise<ChatIntent | null>;
}

export interface KnowledgeSearchOptions {
  sourceType: KnowledgeSourceType;
  limit: number;
  minSimilarity?: number;
  maxPerSource?: number;
}

export interface KnowledgeRetrieverPort {
  searchSimilar(
    embedding: number[],
    options: KnowledgeSearchOptions,
  ): Promise<RetrievedKnowledgeChunk[]>;
}

export interface ChatUserContextPort {
  getUserContext(userId: string): Promise<ChatUserContext>;
  getOrders?(userId: string): Promise<{
    recentOrders: ChatOrderSummary[];
    purchasedProductIds: string[];
    purchasedArtists: string[];
    preferredGenres: string[];
  }>;
  getWishlist?(userId: string): Promise<ChatUserContext["wishlist"]>;
  getCart?(userId: string): Promise<ChatCartItemSummary[]>;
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
  ): Promise<ChatRecommendedProduct[]>;
  findByFilters?(
    input: FindByFiltersInput,
  ): Promise<ChatRecommendedProduct[]>;
  searchHybrid?(
    input: HybridCatalogSearchInput,
  ): Promise<ChatRecommendedProduct[]>;
  findRecommendations(
    input: FindRecommendationsInput,
  ): Promise<ChatRecommendedProduct[]>;
}
