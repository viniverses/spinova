import type {
  CatalogStructuredFilter,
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

export interface ChatCatalogPort {
  findByIds(productIds: string[]): Promise<ChatRecommendedProduct[]>;
  findByTextMatch(
    query: string,
    limit: number,
  ): Promise<ChatRecommendedProduct[]>;
  findByFilters?(
    input: FindByFiltersInput,
  ): Promise<ChatRecommendedProduct[]>;
  findRecommendations(
    input: FindRecommendationsInput,
  ): Promise<ChatRecommendedProduct[]>;
}
