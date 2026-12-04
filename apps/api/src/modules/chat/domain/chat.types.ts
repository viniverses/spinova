export type ChatRole = "user" | "assistant";

export interface ChatHistoryMessage {
  role: ChatRole;
  content: string;
}

export interface SendChatMessageInput {
  userId: string;
  message: string;
  history: ChatHistoryMessage[];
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
  sortBy?: "price_asc" | "price_desc" | "release_desc" | "newest";
}

export interface ChatRecommendedProduct {
  id: string;
  title: string;
  artist: { id: string; name: string; slug: string };
  price: string;
  compareAtPrice: string | null;
  edition: "standard" | "deluxe" | "colored";
  format: "vinyl" | "cd" | "cassette";
  inStock: boolean;
  isImported: boolean;
  genre: string | null;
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
  | { type: "activity"; activity: ChatActivityItem }
  | { type: "sources"; sources: ChatSource[] }
  | { type: "products"; products: ChatRecommendedProduct[] }
  | { type: "delta"; content: string }
  | { type: "done" }
  | { type: "error"; code: string; message: string };

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
