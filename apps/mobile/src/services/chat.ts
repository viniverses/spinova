import axios from "axios";

import type { AgentActivityItem } from "@/components/beui/components/agent-activity";
import type { CitationItem } from "@/components/beui/components/citations";
import type { StreamingResponseStatus } from "@/components/beui/components/streaming-response";
import { api } from "./api";
import { buildLocalPreviewResponse } from "./chat-preview";
import type { ProductCatalogItem } from "./products";

export type ChatRole = "user" | "assistant";

export type ChatSource = CitationItem & {
  helpTopicId?: string;
};

export type ChatRecommendedProduct = Pick<
  ProductCatalogItem,
  | "id"
  | "title"
  | "artist"
  | "price"
  | "compareAtPrice"
  | "edition"
  | "format"
  | "inStock"
  | "isImported"
  | "genre"
  | "image"
>;

export type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  status?: StreamingResponseStatus;
  activities?: AgentActivityItem[];
  sources?: ChatSource[];
  recommendedProducts?: ChatRecommendedProduct[];
};

export type SendChatMessageInput = {
  message: string;
  history: Array<{ role: ChatRole; content: string }>;
};

export type SendChatMessageResult = {
  reply: string;
  activities: AgentActivityItem[];
  sources: ChatSource[];
  recommendedProducts: ChatRecommendedProduct[];
  sourceMode: "api" | "local-preview";
};

function shouldFallbackToPreview(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  // Endpoint not yet deployed on the API server
  if (error.response?.status === 404) return true;
  // Allow local preview in dev when the API server is offline
  if (__DEV__ && !error.response) return true;
  return false;
}

/**
 * Sends a message to the Spinova AI chat endpoint (Ollama + RAG).
 * Falls back to the local RAG + catalog preview responder only when
 * `/chat/messages` returns 404 (not yet implemented) or when offline in dev.
 */
export async function sendChatMessage(
  input: SendChatMessageInput,
): Promise<SendChatMessageResult> {
  try {
    const { data } = await api.post<{ data: SendChatMessageResult }>(
      "/chat/messages",
      input,
    );
    return {
      ...data.data,
      sourceMode: "api",
    };
  } catch (error) {
    if (shouldFallbackToPreview(error)) {
      return buildLocalPreviewResponse(input.message);
    }
    throw error;
  }
}
