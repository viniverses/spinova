import type {
  ParsedQueryCatalogArgs,
  ParsedRecommendationsArgs,
  ParsedSearchHelpArgs,
  ToolValidationResult,
} from "../domain/chat-tools.ts";
import type {
  AppendChatMessageInput,
  CatalogStructuredFilter,
  ChatCartItemSummary,
  ChatLlmStreamChunk,
  ChatLlmTurnOptions,
  ChatOrderSummary,
  ChatRecommendedProduct,
  ChatThreadSummary,
  ChatToolDefinition,
  ChatUserContext,
  KnowledgeSourceType,
  LlmMessage,
  RetrievedKnowledgeChunk,
  StoredChatMessage,
} from "../domain/chat.types.ts";

export interface ChatToolRegistryPort {
  readonly definitions: ChatToolDefinition[];
  parseQueryCatalogArgs(
    raw: Record<string, unknown>,
  ): ToolValidationResult<ParsedQueryCatalogArgs>;
  parseRecommendationsArgs(
    raw: Record<string, unknown>,
  ): ToolValidationResult<ParsedRecommendationsArgs>;
  parseSearchHelpArgs(
    raw: Record<string, unknown>,
    fallbackQuery: string,
  ): ToolValidationResult<ParsedSearchHelpArgs>;
}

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

export interface HybridKnowledgeSearchInput {
  query: string;
  queryEmbedding?: number[];
  sourceType: KnowledgeSourceType;
  limit: number;
  minSimilarity?: number;
  maxPerSource?: number;
}

export interface KnowledgeRetrieverPort {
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

export interface VectorCatalogSearchInput {
  queryEmbedding: number[];
  filter?: CatalogStructuredFilter | null;
  excludeProductIds?: string[];
  minVectorSimilarity?: number;
  limit: number;
}

export interface CatalogSearchResult {
  products: ChatRecommendedProduct[];
  totalMatching: number;
  hasMore: boolean;
  includedPriceTies?: boolean;
}

export interface ChatCatalogPort {
  findByIds(productIds: string[]): Promise<ChatRecommendedProduct[]>;
  findByTextMatch(
    query: string,
    limit: number,
    filter?: CatalogStructuredFilter | null,
    excludeProductIds?: string[],
  ): Promise<CatalogSearchResult>;
  findByFilters(
    input: FindByFiltersInput,
  ): Promise<CatalogSearchResult>;
  searchByVector(
    input: VectorCatalogSearchInput,
  ): Promise<ChatRecommendedProduct[]>;
  findRecommendations(
    input: FindRecommendationsInput,
  ): Promise<ChatRecommendedProduct[]>;
}

export interface ChatThreadStorePort {
  createThreadWithMessages(input: {
    userId: string;
    title?: string | null;
    messages: AppendChatMessageInput[];
  }): Promise<ChatThreadSummary>;
  findThreadById(
    threadId: string,
    userId: string,
  ): Promise<ChatThreadSummary | null>;
  listThreads(userId: string, limit?: number): Promise<ChatThreadSummary[]>;
  deleteThread(threadId: string, userId: string): Promise<boolean>;
  getMessages(threadId: string, userId: string): Promise<StoredChatMessage[]>;
  appendMessages(input: {
    threadId: string;
    userId: string;
    messages: AppendChatMessageInput[];
  }): Promise<void>;
  replaceMessagesFromSequence(input: {
    threadId: string;
    userId: string;
    fromSequence: number;
    expectedLastSequence: number;
    messages: AppendChatMessageInput[];
  }): Promise<void>;
}
