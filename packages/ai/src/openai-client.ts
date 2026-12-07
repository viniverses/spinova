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
  temperature?: number;
  numPredict?: number;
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
  model: string;
  embedModel: string;
  embedDimensions?: number;
  timeoutMs: number;
  embedTimeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
  fetchImpl?: typeof fetch;
}

const parseArguments = (raw: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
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

    this.client = new OpenAI({
      apiKey: config.apiKey ?? "ollama",
      ...(config.baseUrl ? { baseURL: config.baseUrl.replace(/\/+$/, "") } : {}),
      maxRetries: 0,
      timeout: this.timeoutMs,
      ...(config.fetchImpl ? { fetch: config.fetchImpl } : {}),
    });
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];
    try {
      const res = await this.client.embeddings.create(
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

      return [...res.data]
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding);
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

      const stream = await this.client.chat.completions.create(
        {
          model: this.model,
          messages: toOpenAiMessages(messages),
          stream: true,
          temperature: options?.temperature ?? this.temperature,
          max_tokens: options?.numPredict ?? this.maxTokens,
          ...(tools ? { tools, tool_choice: "auto" as const } : {}),
        },
        { signal, timeout: this.timeoutMs },
      );

      const toolCalls = new Map<
        number,
        { id?: string; name: string; args: string }
      >();

      for await (const chunk of stream) {
        if (signal?.aborted) return;
        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;

        for (const tc of delta.tool_calls ?? []) {
          const entry = toolCalls.get(tc.index) ?? { name: "", args: "" };
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) entry.name += tc.function.name;
          if (tc.function?.arguments) entry.args += tc.function.arguments;
          toolCalls.set(tc.index, entry);
        }

        if (delta.content && toolCalls.size === 0) {
          yield { type: "delta", content: delta.content };
        }
      }

      if (signal?.aborted) return;

      if (toolCalls.size > 0) {
        const assembled: AiToolCall[] = [...toolCalls.entries()]
          .sort(([a], [b]) => a - b)
          .filter(([, entry]) => entry.name.trim().length > 0)
          .map(([, entry]) => ({
            ...(entry.id ? { id: entry.id } : {}),
            function: {
              name: entry.name.trim(),
              arguments: parseArguments(entry.args),
            },
          }));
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
