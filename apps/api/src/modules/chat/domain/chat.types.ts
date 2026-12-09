export type ChatRole = "user" | "assistant";

export interface SendChatMessageInput {
  userId: string;
  threadId?: string;
  message: string;
  regenerate?: boolean;
}

export interface ChatThreadSummary {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredChatMessage {
  id: string;
  threadId: string;
  sequence: number;
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls: ChatToolCall[] | null;
  toolName: string | null;
  toolCallId: string | null;
  sources: ChatSource[] | null;
  products: ChatRecommendedProduct[] | null;
  createdAt: string;
}

export interface AppendChatMessageInput {
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ChatToolCall[] | null;
  toolName?: string | null;
  toolCallId?: string | null;
  sources?: ChatSource[] | null;
  products?: ChatRecommendedProduct[] | null;
}

export interface ChatThreadUiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  sources: ChatSource[];
  products: ChatRecommendedProduct[];
}

export type ChatActivityItem =
  | {
      id: string;
      type: "step";
      label: string;
      status: "active" | "complete";
    }
  | {
      id: string;
      type: "search";
      query: string;
      results?: Array<{ id: string; title: string; domain?: string }>;
    };

export interface ChatSource {
  id: string;
  title: string;
  domain?: string;
  helpTopicId?: string;
}

export interface CatalogStructuredFilter {
  onSale?: boolean;
  edition?: ChatRecommendedProduct["edition"];
  format?: ChatRecommendedProduct["format"];
  isImported?: boolean;
  inStockOnly?: boolean;
  maxPrice?: number;
  minPrice?: number;
  sortBy?: "relevance" | "price_asc" | "price_desc" | "release_desc";
}

export interface ChatRecommendedProduct {
  id: string;
  albumId?: string;
  title: string;
  artist: { id: string; name: string; slug: string };
  sku?: string;
  price: string;
  compareAtPrice: string | null;
  currency?: "BRL";
  edition: "standard" | "deluxe" | "colored";
  format: "vinyl" | "cd" | "cassette";
  stockQuantity: number;
  inStock: boolean;
  isImported: boolean;
  genre: string | null;
  releaseDate: string | null;
  description?: string | null;
  image: { url: string; altText: string | null } | null;
}

export type KnowledgeSourceType = "help_topic" | "product";

export interface RetrievedKnowledgeChunk {
  id: string;
  sourceType: KnowledgeSourceType;
  sourceId: string;
  title: string;
  content: string;
  metadata: {
    domain?: string;
    helpTopicId?: string;
    productId?: string;
  };
  similarity: number;
}

export interface ChatOrderSummary {
  id: string;
  status:
    | "pending"
    | "paid"
    | "processing"
    | "shipped"
    | "delivered"
    | "cancelled"
    | "refunded";
  total: string;
  createdAt: string;
  items: Array<{
    productId: string;
    title: string;
    artistName: string;
    genre: string | null;
    quantity: number;
  }>;
}

export interface ChatCartItemSummary {
  productId: string;
  title: string;
  artistName: string;
  genre: string | null;
  quantity: number;
  price: string;
}

export interface ChatUserContext {
  recentOrders: ChatOrderSummary[];
  purchasedProductIds: string[];
  purchasedArtists: string[];
  preferredGenres: string[];
  wishlist: Array<{
    productId: string;
    title: string;
    artistName: string;
    genre: string | null;
  }>;
  cart?: ChatCartItemSummary[];
}

export type ChatStreamEvent =
  | { type: "thread"; threadId: string }
  | { type: "activity"; activity: ChatActivityItem }
  | { type: "sources"; sources: ChatSource[] }
  | { type: "products"; products: ChatRecommendedProduct[] }
  | { type: "delta"; content: string }
  | { type: "done" }
  | { type: "error"; code: string; message: string };

export interface ChatToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatToolCall {
  id?: string;
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
  parseError?: string;
}

export type LlmMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ChatToolCall[] }
  | {
      role: "tool";
      content: string;
      tool_name: string;
      tool_call_id?: string;
    };

export interface ChatLlmUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export type ChatLlmStreamChunk =
  | { type: "delta"; content: string }
  | { type: "tool_calls"; toolCalls: ChatToolCall[] }
  | { type: "usage"; usage: ChatLlmUsage };

export interface ChatLlmTurnOptions {
  tools?: ChatToolDefinition[];
  toolChoice?: "auto" | "none";
  temperature?: number;
  maxTokens?: number;
}
