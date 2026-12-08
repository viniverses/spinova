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

const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEEPSEEK_DEFAULT_MODEL = "deepseek-chat";

const normalizeOllamaV1Url = (baseUrl: string): string => {
  const clean = baseUrl.replace(/\/+$/, "");
  return clean.endsWith("/v1") ? clean : `${clean}/v1`;
};

export const resolveAiClientConfig = (
  overrides: Partial<OpenAiCompatibleClientConfig> = {},
): OpenAiCompatibleClientConfig => {
  const useDeepSeek = Boolean(env.DEEPSEEK_API_KEY);
  const useOpenAi = !useDeepSeek && Boolean(env.OPENAI_API_KEY);

  const defaultBaseUrl = useDeepSeek
    ? (env.DEEPSEEK_API_URL ?? DEEPSEEK_DEFAULT_BASE_URL)
    : useOpenAi
      ? (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1")
      : (env.OPENAI_BASE_URL ?? normalizeOllamaV1Url(env.OLLAMA_BASE_URL));

  const defaultApiKey = useDeepSeek
    ? env.DEEPSEEK_API_KEY!
    : (env.OPENAI_API_KEY ?? "ollama");

  const defaultModel = useDeepSeek
    ? (env.DEEPSEEK_MODEL ?? DEEPSEEK_DEFAULT_MODEL)
    : (env.OPENAI_MODEL ?? env.OLLAMA_MODEL);

  // DeepSeek does not expose an /embeddings endpoint, so embeddings route to OpenAI or Ollama.
  const defaultEmbedBaseUrl = env.OPENAI_API_KEY
    ? (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1")
    : normalizeOllamaV1Url(env.OLLAMA_BASE_URL);

  const defaultEmbedApiKey = env.OPENAI_API_KEY ?? "ollama";

  return {
    baseUrl: overrides.baseUrl ?? defaultBaseUrl,
    apiKey: overrides.apiKey ?? defaultApiKey,
    embedBaseUrl: overrides.embedBaseUrl ?? defaultEmbedBaseUrl,
    embedApiKey: overrides.embedApiKey ?? defaultEmbedApiKey,
    model: overrides.model ?? defaultModel,
    embedModel:
      overrides.embedModel ?? env.OPENAI_EMBED_MODEL ?? env.OLLAMA_EMBED_MODEL,
    embedDimensions: overrides.embedDimensions ?? env.OPENAI_EMBED_DIMENSIONS,
    timeoutMs: overrides.timeoutMs ?? env.OLLAMA_TIMEOUT_MS,
    embedTimeoutMs: overrides.embedTimeoutMs ?? env.OLLAMA_EMBED_TIMEOUT_MS,
    ...overrides,
  };
};

export const createAiClient = (
  overrides: Partial<OpenAiCompatibleClientConfig> = {},
): OpenAiCompatibleClient =>
  new OpenAiCompatibleClient(resolveAiClientConfig(overrides));
