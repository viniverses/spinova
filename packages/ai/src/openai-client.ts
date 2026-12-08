import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";

export interface AiToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AiToolCall {
  id?: string;
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
  parseError?: string;
}

export type AiMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: AiToolCall[] }
  | {
      role: "tool";
      content: string;
      tool_name: string;
      tool_call_id?: string;
    };

export type AiChatStreamChunk =
  | { type: "delta"; content: string }
  | { type: "tool_calls"; toolCalls: AiToolCall[] };

export interface AiChatTurnOptions {
  tools?: AiToolDefinition[];
  toolChoice?: "auto" | "none";
  temperature?: number;
  maxTokens?: number;
}

export interface AiChatProvider {
  streamChatTurn(
    messages: AiMessage[],
    options?: AiChatTurnOptions,
    signal?: AbortSignal,
  ): AsyncGenerator<AiChatStreamChunk, void, unknown>;
}

export interface AiEmbeddingProvider {
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

export type AiProviderErrorCode =
  | "TIMEOUT"
  | "UNAVAILABLE"
  | "HTTP_ERROR"
  | "INVALID_RESPONSE";

export class AiProviderError extends Error {
  public readonly provider = "openai";
  public readonly code: AiProviderErrorCode;
  public readonly statusCode?: number;

  constructor(
    message: string,
    options: {
      code: AiProviderErrorCode;
      statusCode?: number;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options.cause });
    this.name = "AiProviderError";
    this.code = options.code;
    this.statusCode = options.statusCode;
  }
}

export interface OpenAiCompatibleClientConfig {
  baseUrl?: string;
  apiKey?: string;
  embedBaseUrl?: string;
  embedApiKey?: string;
  model: string;
  embedModel: string;
  embedDimensions?: number;
  timeoutMs: number;
  embedTimeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
  fetchImpl?: typeof fetch;
}

const parseArguments = (
  raw: string,
  truncated: boolean,
): { arguments: Record<string, unknown>; parseError?: string } => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return truncated
      ? {
          arguments: {},
          parseError: "Argumentos JSON truncados pelo limite de tokens.",
        }
      : { arguments: {} };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return { arguments: parsed as Record<string, unknown> };
    }
    return {
      arguments: {},
      parseError: "Os argumentos da ferramenta devem ser um objeto JSON.",
    };
  } catch {
    return {
      arguments: {},
      parseError: truncated
        ? "Argumentos JSON truncados pelo limite de tokens."
        : "Argumentos JSON malformados na chamada de ferramenta.",
    };
  }
};

const toProviderError = (error: unknown, context: string): AiProviderError => {
  if (error instanceof AiProviderError) return error;
  if (
    error instanceof OpenAI.APIConnectionTimeoutError ||
    ((error instanceof Error || error instanceof DOMException) &&
      error.name === "TimeoutError")
  ) {
    return new AiProviderError(`${context} timed out`, {
      code: "TIMEOUT",
      cause: error,
    });
  }
  if (error instanceof OpenAI.APIError && typeof error.status === "number") {
    return new AiProviderError(
      `AI provider HTTP ${error.status} on ${context}: ${error.message}`,
      { code: "HTTP_ERROR", statusCode: error.status, cause: error },
    );
  }
  return new AiProviderError(`${context} failed`, {
    code: "UNAVAILABLE",
    cause: error,
  });
};

export const toOpenAiMessages = (
  messages: AiMessage[],
): ChatCompletionMessageParam[] => {
  const out: ChatCompletionMessageParam[] = [];
  let pendingIds: string[] = [];

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]!;
    if (msg.role === "system" || msg.role === "user") {
      pendingIds = [];
      out.push({ role: msg.role, content: msg.content });
    } else if (msg.role === "assistant") {
      if (msg.tool_calls?.length) {
        const calls = msg.tool_calls.map((call, idx) => ({
          id: call.id?.trim() || `call_${i}_${idx}`,
          type: "function" as const,
          function: {
            name: call.function.name,
            arguments: JSON.stringify(call.function.arguments ?? {}),
          },
        }));
        pendingIds = calls.map((c) => c.id);
        out.push({
          role: "assistant",
          content: msg.content || null,
          tool_calls: calls,
        });
      } else {
        pendingIds = [];
        out.push({ role: "assistant", content: msg.content });
      }
    } else {
      const explicitId = msg.tool_call_id?.trim();
      const toolCallId = explicitId || pendingIds.shift() || `call_${i}_0`;
      if (explicitId) {
        pendingIds = pendingIds.filter((id) => id !== explicitId);
      }
      out.push({ role: "tool", tool_call_id: toolCallId, content: msg.content });
    }
  }

  return out;
};

export class OpenAiCompatibleClient
  implements AiChatProvider, AiEmbeddingProvider
{
  private readonly client: OpenAI;
  private readonly embedClient: OpenAI;
  private readonly model: string;
  private readonly embedModel: string;
  private readonly embedDimensions?: number;
  private readonly timeoutMs: number;
  private readonly embedTimeoutMs: number;
  private readonly temperature: number;
  private readonly maxTokens: number;

  constructor(config: OpenAiCompatibleClientConfig) {
    this.model = config.model;
    this.embedModel = config.embedModel;
    this.embedDimensions = config.embedDimensions;
    this.timeoutMs = config.timeoutMs;
    this.embedTimeoutMs = config.embedTimeoutMs ?? Math.min(config.timeoutMs, 10_000);
    this.temperature = config.temperature ?? 0.2;
    this.maxTokens = config.maxTokens ?? 1024;

    const cleanBaseUrl = config.baseUrl?.replace(/\/+$/, "");
    const chatApiKey = config.apiKey ?? "ollama";

    this.client = new OpenAI({
      apiKey: chatApiKey,
      ...(cleanBaseUrl ? { baseURL: cleanBaseUrl } : {}),
      maxRetries: 0,
      timeout: this.timeoutMs,
      ...(config.fetchImpl ? { fetch: config.fetchImpl } : {}),
    });

    const cleanEmbedBaseUrl = config.embedBaseUrl?.replace(/\/+$/, "");
    const embedApiKey = config.embedApiKey ?? chatApiKey;
    const usesSeparateEmbedClient =
      (cleanEmbedBaseUrl !== undefined && cleanEmbedBaseUrl !== cleanBaseUrl) ||
      embedApiKey !== chatApiKey;

    this.embedClient = usesSeparateEmbedClient
      ? new OpenAI({
          apiKey: embedApiKey,
          ...(cleanEmbedBaseUrl
            ? { baseURL: cleanEmbedBaseUrl }
            : cleanBaseUrl
              ? { baseURL: cleanBaseUrl }
              : {}),
          maxRetries: 0,
          timeout: this.embedTimeoutMs,
          ...(config.fetchImpl ? { fetch: config.fetchImpl } : {}),
        })
      : this.client;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];
    try {
      const res = await this.embedClient.embeddings.create(
        {
          model: this.embedModel,
          input: texts,
          ...(this.embedDimensions ? { dimensions: this.embedDimensions } : {}),
        },
        { signal, timeout: this.embedTimeoutMs },
      );

      if (!Array.isArray(res.data) || res.data.length !== texts.length) {
        throw new AiProviderError("Invalid embeddings payload from AI provider", {
          code: "INVALID_RESPONSE",
        });
      }

      const sorted = [...res.data]
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding);

      for (const vector of sorted) {
        if (!Array.isArray(vector) || vector.length === 0) {
          throw new AiProviderError("Invalid embedding vector from AI provider", {
            code: "INVALID_RESPONSE",
          });
        }
      }

      return sorted;
    } catch (error) {
      if (signal?.aborted) throw error;
      throw toProviderError(error, "/embeddings");
    }
  }

  async *streamChatTurn(
    messages: AiMessage[],
    options?: AiChatTurnOptions,
    signal?: AbortSignal,
  ): AsyncGenerator<AiChatStreamChunk, void, unknown> {
    try {
      const tools: ChatCompletionTool[] | undefined = options?.tools?.length
        ? options.tools.map((t) => ({ type: "function", function: t.function }))
        : undefined;

      const toolChoice = options?.toolChoice ?? "auto";
      const stream = await this.client.chat.completions.create(
        {
          model: this.model,
          messages: toOpenAiMessages(messages),
          stream: true,
          temperature: options?.temperature ?? this.temperature,
          max_tokens: options?.maxTokens ?? this.maxTokens,
          ...(tools ? { tools, tool_choice: toolChoice } : {}),
        },
        { signal, timeout: this.timeoutMs },
      );

      const toolCalls = new Map<
        number,
        { id?: string; name: string; args: string }
      >();
      let finishReason: string | null = null;

      for await (const chunk of stream) {
        if (signal?.aborted) return;
        const choice = chunk.choices?.[0];
        if (choice?.finish_reason) {
          finishReason = choice.finish_reason;
        }
        const delta = choice?.delta;
        if (!delta) continue;

        if (toolChoice !== "none") {
          for (const tc of delta.tool_calls ?? []) {
            const entry = toolCalls.get(tc.index) ?? { name: "", args: "" };
            if (tc.id) entry.id = tc.id;
            if (tc.function?.name) entry.name += tc.function.name;
            if (tc.function?.arguments) entry.args += tc.function.arguments;
            toolCalls.set(tc.index, entry);
          }
        }

        if (delta.content && toolCalls.size === 0) {
          yield { type: "delta", content: delta.content };
        }
      }

      if (signal?.aborted) return;

      if (toolCalls.size > 0 && toolChoice !== "none") {
        const truncated = finishReason === "length";
        const assembled: AiToolCall[] = [...toolCalls.entries()]
          .sort(([a], [b]) => a - b)
          .filter(([, entry]) => entry.name.trim().length > 0)
          .map(([, entry]) => {
            const parsed = parseArguments(entry.args, truncated);
            return {
              ...(entry.id ? { id: entry.id } : {}),
              function: {
                name: entry.name.trim(),
                arguments: parsed.arguments,
              },
              ...(parsed.parseError ? { parseError: parsed.parseError } : {}),
            };
          });
        if (assembled.length > 0) {
          yield { type: "tool_calls", toolCalls: assembled };
        }
      }
    } catch (error) {
      if (signal?.aborted) return;
      throw toProviderError(error, "/chat/completions");
    }
  }
}
