import { env } from "@spinova/env/server";

import { AiClient } from "./client.ts";
import type { AiClientOverrides } from "./types.ts";

export { AiClient } from "./client.ts";
export {
  AiProviderError,
  type AiChatProvider,
  type AiChatStreamChunk,
  type AiChatTurnOptions,
  type AiClientConfig,
  type AiClientOverrides,
  type AiEmbeddingProvider,
  type AiMessage,
  type AiProviderErrorCode,
  type AiTokenUsage,
  type AiToolCall,
  type AiToolDefinition,
} from "./types.ts";

export const createAiClient = (overrides: AiClientOverrides = {}): AiClient =>
  new AiClient({
    chat: {
      baseUrl: env.AI_BASE_URL,
      apiKey: env.AI_API_KEY,
      model: env.AI_MODEL,
      timeoutMs: env.AI_TIMEOUT_MS,
      ...overrides.chat,
    },
    embed: {
      baseUrl: env.AI_EMBED_BASE_URL,
      apiKey: env.AI_EMBED_API_KEY,
      model: env.AI_EMBED_MODEL,
      dimensions: env.AI_EMBED_DIMENSIONS,
      timeoutMs: env.AI_EMBED_TIMEOUT_MS,
      ...overrides.embed,
    },
    fetchImpl: overrides.fetchImpl,
  });
