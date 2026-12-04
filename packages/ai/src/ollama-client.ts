export interface AiToolFunctionDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiToolDefinition {
  type: "function";
  function: AiToolFunctionDefinition;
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
  streamChat(
    messages: AiMessage[],
    signal?: AbortSignal,
  ): AsyncGenerator<string, void, unknown>;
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

export interface AiProviderErrorOptions {
  provider: string;
  code: AiProviderErrorCode;
  statusCode?: number;
  cause?: unknown;
}

export class AiProviderError extends Error {
  public readonly provider: string;
  public readonly code: AiProviderErrorCode;
  public readonly statusCode?: number;

  constructor(message: string, options: AiProviderErrorOptions) {
    super(message, { cause: options.cause });
    this.name = "AiProviderError";
    this.provider = options.provider;
    this.code = options.code;
    this.statusCode = options.statusCode;
  }
}

export interface OllamaClientConfig {
  baseUrl: string;
  model: string;
  embedModel: string;
  timeoutMs: number;
  embedTimeoutMs?: number;
  temperature?: number;
  numPredict?: number;
  numCtx?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_EMBED_TIMEOUT_MS = 10_000;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const normalizeToolArguments = (raw: unknown): Record<string, unknown> => {
  if (isPlainObject(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return isPlainObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
};

const parseToolCalls = (raw: unknown): AiToolCall[] => {
  if (!Array.isArray(raw)) return [];

  const calls: AiToolCall[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const fn = item.function;
    if (!isPlainObject(fn) || typeof fn.name !== "string") continue;

    const name = fn.name.trim();
    if (name.length === 0) continue;

    const id =
      typeof item.id === "string" && item.id.trim().length > 0
        ? item.id.trim()
        : undefined;

    calls.push({
      ...(id ? { id } : {}),
      function: {
        name,
        arguments: normalizeToolArguments(fn.arguments),
      },
    });
  }

  return calls;
};

const parseChatLine = (
  rawLine: string,
): { content: string; toolCalls: AiToolCall[]; done: boolean } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawLine);
  } catch (cause) {
    throw new AiProviderError("Malformed NDJSON chunk from Ollama", {
      provider: "ollama",
      code: "INVALID_RESPONSE",
      cause,
    });
  }

  if (!isPlainObject(parsed)) {
    throw new AiProviderError("Invalid chat chunk payload from Ollama", {
      provider: "ollama",
      code: "INVALID_RESPONSE",
    });
  }

  if (typeof parsed.error === "string" && parsed.error.length > 0) {
    throw new AiProviderError(parsed.error, {
      provider: "ollama",
      code: "HTTP_ERROR",
    });
  }

  const message = isPlainObject(parsed.message) ? parsed.message : undefined;

  return {
    content: typeof message?.content === "string" ? message.content : "",
    toolCalls: parseToolCalls(message?.tool_calls),
    done: Boolean(parsed.done),
  };
};

const isTimeoutError = (cause: unknown): boolean =>
  (cause instanceof Error || cause instanceof DOMException) &&
  cause.name === "TimeoutError";

async function* readNdjsonLines(
  body: ReadableStream<Uint8Array>,
  onActivity: () => void,
  signal?: AbortSignal,
): AsyncGenerator<string, void, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        return;
      }

      const { value, done } = await reader.read();
      if (done) {
        completed = true;
        break;
      }
      onActivity();

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (line) yield line;
      }
    }

    const trailing = (buffer + decoder.decode()).trim();
    if (trailing) yield trailing;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!completed) {
      await reader.cancel().catch(() => undefined);
    }
    reader.releaseLock();
  }
}

export class OllamaClient implements AiChatProvider, AiEmbeddingProvider {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly embedModel: string;
  private readonly timeoutMs: number;
  private readonly embedTimeoutMs: number;
  private readonly temperature: number;
  private readonly numPredict: number;
  private readonly numCtx: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: OllamaClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.model = config.model;
    this.embedModel = config.embedModel;
    this.timeoutMs = config.timeoutMs;
    this.embedTimeoutMs =
      config.embedTimeoutMs ??
      Math.min(config.timeoutMs, DEFAULT_EMBED_TIMEOUT_MS);
    this.temperature = config.temperature ?? 0.2;
    this.numPredict = config.numPredict ?? 650;
    this.numCtx = config.numCtx ?? 8192;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private async request(
    path: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
    externalSignal?: AbortSignal,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
    } catch (cause) {
      if (externalSignal?.aborted) throw cause;
      const isTimeout = isTimeoutError(cause);
      throw new AiProviderError(`Ollama request failed (${path})`, {
        provider: "ollama",
        code: isTimeout ? "TIMEOUT" : "UNAVAILABLE",
        cause,
      });
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new AiProviderError(
        `Ollama HTTP ${response.status} on ${path}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
        { provider: "ollama", code: "HTTP_ERROR", statusCode: response.status },
      );
    }

    return response;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];

    const timeout = AbortSignal.timeout(this.embedTimeoutMs);
    const reqSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const response = await this.request(
      "/api/embed",
      { model: this.embedModel, input: texts },
      reqSignal,
      signal,
    );

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (cause) {
      if (signal?.aborted) throw cause;
      if (isTimeoutError(cause) || timeout.aborted) {
        throw new AiProviderError("Ollama /api/embed timed out", {
          provider: "ollama",
          code: "TIMEOUT",
          cause,
        });
      }
      throw new AiProviderError("Invalid JSON from Ollama /api/embed", {
        provider: "ollama",
        code: "INVALID_RESPONSE",
        cause,
      });
    }

    if (
      !isPlainObject(payload) ||
      !Array.isArray(payload.embeddings) ||
      payload.embeddings.length !== texts.length ||
      !payload.embeddings.every(
        (vec) =>
          Array.isArray(vec) &&
          vec.length > 0 &&
          vec.every((n) => typeof n === "number" && Number.isFinite(n)),
      )
    ) {
      throw new AiProviderError("Invalid embeddings payload from Ollama", {
        provider: "ollama",
        code: "INVALID_RESPONSE",
      });
    }

    return payload.embeddings as number[][];
  }

  async *streamChat(
    messages: AiMessage[],
    signal?: AbortSignal,
  ): AsyncGenerator<string, void, unknown> {
    for await (const chunk of this.streamChatTurn(messages, undefined, signal)) {
      if (chunk.type === "delta") {
        yield chunk.content;
      }
    }
  }

  async *streamChatTurn(
    messages: AiMessage[],
    options?: AiChatTurnOptions,
    signal?: AbortSignal,
  ): AsyncGenerator<AiChatStreamChunk, void, unknown> {
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const resetTimer = () => {
      clearTimeout(timer);
      if (!controller.signal.aborted) {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort(
            new DOMException("Ollama stream timed out", "TimeoutError"),
          );
        }, this.timeoutMs);
      }
    };

    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) controller.abort();
    resetTimer();

    try {
      const requestBody: Record<string, unknown> = {
        model: this.model,
        messages,
        stream: true,
        options: {
          temperature: options?.temperature ?? this.temperature,
          num_predict: options?.numPredict ?? this.numPredict,
          num_ctx: this.numCtx,
        },
      };

      if (options?.tools && options.tools.length > 0) {
        requestBody.tools = options.tools;
      }

      const response = await this.request(
        "/api/chat",
        requestBody,
        controller.signal,
        signal,
      );

      if (!response.body) {
        throw new AiProviderError("Empty response body from Ollama /api/chat", {
          provider: "ollama",
          code: "INVALID_RESPONSE",
        });
      }

      let receivedDone = false;
      for await (const line of readNdjsonLines(
        response.body,
        resetTimer,
        controller.signal,
      )) {
        const { content, toolCalls, done } = parseChatLine(line);
        if (content) {
          yield { type: "delta", content };
        }
        if (toolCalls.length > 0) {
          yield { type: "tool_calls", toolCalls };
        }
        if (done) {
          receivedDone = true;
          return;
        }
      }

      if (!receivedDone && !signal?.aborted) {
        if (timedOut) {
          throw new AiProviderError(
            "Ollama stream timed out waiting for tokens",
            {
              provider: "ollama",
              code: "TIMEOUT",
            },
          );
        }
        throw new AiProviderError(
          "Ollama stream ended unexpectedly before completion",
          {
            provider: "ollama",
            code: "UNAVAILABLE",
          },
        );
      }
    } catch (error) {
      if (signal?.aborted) return;
      if (timedOut) {
        throw new AiProviderError(
          "Ollama stream timed out waiting for tokens",
          {
            provider: "ollama",
            code: "TIMEOUT",
            cause: error,
          },
        );
      }
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError("Ollama stream interrupted", {
        provider: "ollama",
        code: "UNAVAILABLE",
        cause: error,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
