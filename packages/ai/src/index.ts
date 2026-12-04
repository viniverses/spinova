import { env } from "@spinova/env/server";

import { OllamaClient, type OllamaClientConfig } from "./ollama-client.ts";

export {
  AiProviderError,
  OllamaClient,
  type AiChatProvider,
  type AiChatStreamChunk,
  type AiChatTurnOptions,
  type AiEmbeddingProvider,
  type AiMessage,
  type AiProviderErrorCode,
  type AiProviderErrorOptions,
  type AiToolCall,
  type AiToolDefinition,
  type AiToolFunctionDefinition,
  type OllamaClientConfig,
} from "./ollama-client.ts";

export const createOllamaClient = (
  overrides: Partial<OllamaClientConfig> = {},
): OllamaClient =>
  new OllamaClient({
    baseUrl: env.OLLAMA_BASE_URL,
    model: env.OLLAMA_MODEL,
    embedModel: env.OLLAMA_EMBED_MODEL,
    timeoutMs: env.OLLAMA_TIMEOUT_MS,
    embedTimeoutMs: env.OLLAMA_EMBED_TIMEOUT_MS,
    numCtx: env.OLLAMA_NUM_CTX,
    ...overrides,
  });
