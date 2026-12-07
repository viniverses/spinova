import { env } from "@spinova/env/server";

import {
  OpenAiCompatibleClient,
  type OpenAiCompatibleClientConfig,
} from "./openai-client.ts";

export {
  AiProviderError,
  OpenAiCompatibleClient,
  toOpenAiMessages,
  type AiChatProvider,
  type AiChatStreamChunk,
  type AiChatTurnOptions,
  type AiEmbeddingProvider,
  type AiMessage,
  type AiProviderErrorCode,
  type AiToolCall,
  type AiToolDefinition,
  type OpenAiCompatibleClientConfig,
} from "./openai-client.ts";

const normalizeOllamaV1Url = (baseUrl: string): string => {
  const clean = baseUrl.replace(/\/+$/, "");
  return clean.endsWith("/v1") ? clean : `${clean}/v1`;
};

export const resolveAiClientConfig = (
  overrides: Partial<OpenAiCompatibleClientConfig> = {},
): OpenAiCompatibleClientConfig => ({
  baseUrl:
    overrides.baseUrl ??
    env.OPENAI_BASE_URL ??
    (env.OPENAI_API_KEY
      ? "https://api.openai.com/v1"
      : normalizeOllamaV1Url(env.OLLAMA_BASE_URL)),
  apiKey: overrides.apiKey ?? env.OPENAI_API_KEY ?? "ollama",
  model: overrides.model ?? env.OPENAI_MODEL ?? env.OLLAMA_MODEL,
  embedModel:
    overrides.embedModel ?? env.OPENAI_EMBED_MODEL ?? env.OLLAMA_EMBED_MODEL,
  embedDimensions: overrides.embedDimensions ?? env.OPENAI_EMBED_DIMENSIONS,
  timeoutMs: overrides.timeoutMs ?? env.OLLAMA_TIMEOUT_MS,
  embedTimeoutMs: overrides.embedTimeoutMs ?? env.OLLAMA_EMBED_TIMEOUT_MS,
  ...overrides,
});

export const createAiClient = (
  overrides: Partial<OpenAiCompatibleClientConfig> = {},
): OpenAiCompatibleClient =>
  new OpenAiCompatibleClient(resolveAiClientConfig(overrides));
