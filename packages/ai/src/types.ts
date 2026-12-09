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

export interface AiTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export type AiChatStreamChunk =
  | { type: "delta"; content: string }
  | { type: "tool_calls"; toolCalls: AiToolCall[] }
  | { type: "usage"; usage: AiTokenUsage };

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

export interface AiClientConfig {
  chat: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    temperature?: number;
    maxTokens?: number;
  };
  embed: {
    baseUrl: string;
    apiKey: string;
    model: string;
    dimensions?: number;
    timeoutMs: number;
  };
  fetchImpl?: typeof fetch;
}

export interface AiClientOverrides {
  chat?: Partial<AiClientConfig["chat"]>;
  embed?: Partial<AiClientConfig["embed"]>;
  fetchImpl?: typeof fetch;
}
