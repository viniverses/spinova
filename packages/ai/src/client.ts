import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";

import {
  AiProviderError,
  type AiChatProvider,
  type AiChatStreamChunk,
  type AiChatTurnOptions,
  type AiClientConfig,
  type AiEmbeddingProvider,
  type AiMessage,
  type AiTokenUsage,
  type AiToolCall,
} from "./types.ts";

// parseError messages are returned in Portuguese because they are fed back to the curator LLM.
const parseToolArguments = (
  raw: string,
  truncated: boolean,
): { arguments: Record<string, unknown>; parseError?: string } => {
  const trimmed = raw.trim();
  if (!trimmed) {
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

const toProviderError = (error: unknown, endpoint: string): AiProviderError => {
  if (error instanceof AiProviderError) return error;
  if (
    error instanceof OpenAI.APIConnectionTimeoutError ||
    ((error instanceof Error || error instanceof DOMException) &&
      error.name === "TimeoutError")
  ) {
    return new AiProviderError(`${endpoint} timed out`, {
      code: "TIMEOUT",
      cause: error,
    });
  }
  if (error instanceof OpenAI.APIError && typeof error.status === "number") {
    return new AiProviderError(
      `AI provider HTTP ${error.status} on ${endpoint}: ${error.message}`,
      { code: "HTTP_ERROR", statusCode: error.status, cause: error },
    );
  }
  return new AiProviderError(`${endpoint} failed`, {
    code: "UNAVAILABLE",
    cause: error,
  });
};

export const toOpenAiMessages = (
  messages: AiMessage[],
): ChatCompletionMessageParam[] => {
  const result: ChatCompletionMessageParam[] = [];
  // Tracks unmatched tool_call IDs from the preceding assistant turn so tool
  // results without an explicit tool_call_id still pair in order.
  let pendingIds: string[] = [];

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]!;

    if (msg.role === "system" || msg.role === "user") {
      pendingIds = [];
      result.push({ role: msg.role, content: msg.content });
      continue;
    }

    if (msg.role === "assistant") {
      if (!msg.tool_calls?.length) {
        pendingIds = [];
        result.push({ role: "assistant", content: msg.content });
        continue;
      }

      const calls = msg.tool_calls.map((call, idx) => ({
        id: call.id?.trim() || `call_${i}_${idx}`,
        type: "function" as const,
        function: {
          name: call.function.name,
          arguments: JSON.stringify(call.function.arguments ?? {}),
        },
      }));
      pendingIds = calls.map((c) => c.id);
      result.push({
        role: "assistant",
        content: msg.content || null,
        tool_calls: calls,
      });
      continue;
    }

    const explicitId = msg.tool_call_id?.trim();
    const toolCallId = explicitId || pendingIds.shift() || `call_${i}_0`;
    if (explicitId) {
      pendingIds = pendingIds.filter((id) => id !== explicitId);
    }
    result.push({
      role: "tool",
      tool_call_id: toolCallId,
      content: msg.content,
    });
  }

  return result;
};

export class AiClient implements AiChatProvider, AiEmbeddingProvider {
  private readonly config: AiClientConfig;
  private readonly chatClient: OpenAI;
  private readonly embedClient: OpenAI;

  constructor(config: AiClientConfig) {
    this.config = config;

    const chatBaseURL = config.chat.baseUrl.replace(/\/+$/, "");
    const embedBaseURL = config.embed.baseUrl.replace(/\/+$/, "");

    this.chatClient = new OpenAI({
      baseURL: chatBaseURL,
      apiKey: config.chat.apiKey,
      maxRetries: 0,
      timeout: config.chat.timeoutMs,
      fetch: config.fetchImpl,
    });

    this.embedClient =
      embedBaseURL === chatBaseURL && config.embed.apiKey === config.chat.apiKey
        ? this.chatClient
        : new OpenAI({
            baseURL: embedBaseURL,
            apiKey: config.embed.apiKey,
            maxRetries: 0,
            timeout: config.embed.timeoutMs,
            fetch: config.fetchImpl,
          });
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];
    try {
      const res = await this.embedClient.embeddings.create(
        {
          model: this.config.embed.model,
          input: texts,
          dimensions: this.config.embed.dimensions,
        },
        { signal, timeout: this.config.embed.timeoutMs },
      );

      if (!Array.isArray(res.data) || res.data.length !== texts.length) {
        throw new AiProviderError("Invalid embeddings payload from AI provider", {
          code: "INVALID_RESPONSE",
        });
      }

      const vectors = [...res.data]
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding);

      if (vectors.some((v) => !Array.isArray(v) || v.length === 0)) {
        throw new AiProviderError("Invalid embedding vector from AI provider", {
          code: "INVALID_RESPONSE",
        });
      }

      return vectors;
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
      const allowToolCalls = toolChoice !== "none";

      const stream = await this.chatClient.chat.completions.create(
        {
          model: this.config.chat.model,
          messages: toOpenAiMessages(messages),
          stream: true,
          stream_options: { include_usage: true },
          temperature: options?.temperature ?? this.config.chat.temperature ?? 0.2,
          max_tokens: options?.maxTokens ?? this.config.chat.maxTokens ?? 1024,
          ...(tools ? { tools, tool_choice: toolChoice } : {}),
        },
        { signal, timeout: this.config.chat.timeoutMs },
      );

      const toolCalls = new Map<
        number,
        { id?: string; name: string; args: string }
      >();
      let finishReason: string | null = null;
      let usage: AiTokenUsage | null = null;

      for await (const chunk of stream) {
        if (signal?.aborted) return;

        if (chunk.usage) {
          usage = {
            promptTokens: chunk.usage.prompt_tokens,
            completionTokens: chunk.usage.completion_tokens,
            totalTokens: chunk.usage.total_tokens,
          };
        }

        const choice = chunk.choices?.[0];
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        const delta = choice?.delta;
        if (!delta) continue;

        if (allowToolCalls) {
          for (const tc of delta.tool_calls ?? []) {
            const entry = toolCalls.get(tc.index) ?? { name: "", args: "" };
            if (tc.id) entry.id = tc.id;
            if (tc.function?.name) entry.name += tc.function.name;
            if (tc.function?.arguments) entry.args += tc.function.arguments;
            toolCalls.set(tc.index, entry);
          }
        }

        // Suppress filler text once the model starts emitting tool calls in this turn.
        if (delta.content && toolCalls.size === 0) {
          yield { type: "delta", content: delta.content };
        }
      }

      if (signal?.aborted) return;
      if (usage) yield { type: "usage", usage };

      if (toolCalls.size > 0) {
        const truncated = finishReason === "length";
        const assembled: AiToolCall[] = [...toolCalls.entries()]
          .sort(([a], [b]) => a - b)
          .filter(([, entry]) => entry.name.trim().length > 0)
          .map(([, entry]) => {
            const parsed = parseToolArguments(entry.args, truncated);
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
