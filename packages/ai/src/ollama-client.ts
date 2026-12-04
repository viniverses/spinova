export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiChatProvider {
  streamChat(
    messages: AiMessage[],
    signal?: AbortSignal,
  ): AsyncGenerator<string, void, unknown>;
}

export interface AiEmbeddingProvider {
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

export interface GenerateJsonOptions {
  schema: Record<string, unknown>;
  temperature?: number;
  numPredict?: number;
  timeoutMs?: number;
}

export interface AiStructuredProvider {
  generateJson(
    messages: AiMessage[],
    options: GenerateJsonOptions,
    signal?: AbortSignal,
  ): Promise<unknown>;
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

interface OllamaChatChunk {
  message?: { content?: string };
  done?: boolean;
  error?: string;
}

const parseChatLine = (rawLine: string): { content: string; done: boolean } => {
  let parsed: OllamaChatChunk;
  try {
    parsed = JSON.parse(rawLine) as OllamaChatChunk;
  } catch (cause) {
    throw new AiProviderError("Malformed NDJSON chunk from Ollama", {
      provider: "ollama",
      code: "INVALID_RESPONSE",
      cause,
    });
  }

  if (parsed.error) {
    throw new AiProviderError(parsed.error, {
      provider: "ollama",
      code: "HTTP_ERROR",
    });
  }

  return {
    content: typeof parsed.message?.content === "string" ? parsed.message.content : "",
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

export class OllamaClient
  implements AiChatProvider, AiEmbeddingProvider, AiStructuredProvider
{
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

    let payload: { embeddings?: unknown };
    try {
      payload = (await response.json()) as { embeddings?: unknown };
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

  async generateJson(
    messages: AiMessage[],
    options: GenerateJsonOptions,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const timeoutMs = options.timeoutMs ?? this.embedTimeoutMs;
    const timeout = AbortSignal.timeout(timeoutMs);
    const reqSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const response = await this.request(
      "/api/chat",
      {
        model: this.model,
        messages,
        stream: false,
        format: options.schema,
        options: {
          temperature: options.temperature ?? 0,
          num_predict: options.numPredict ?? 256,
          num_ctx: this.numCtx,
        },
      },
      reqSignal,
      signal,
    );

    let payload: OllamaChatChunk;
    try {
      payload = (await response.json()) as OllamaChatChunk;
    } catch (cause) {
      if (signal?.aborted) throw cause;
      if (isTimeoutError(cause) || timeout.aborted) {
        throw new AiProviderError("Ollama /api/chat (structured) timed out", {
          provider: "ollama",
          code: "TIMEOUT",
          cause,
        });
      }
      throw new AiProviderError("Invalid JSON from Ollama /api/chat", {
        provider: "ollama",
        code: "INVALID_RESPONSE",
        cause,
      });
    }

    if (payload.error) {
      throw new AiProviderError(payload.error, {
        provider: "ollama",
        code: "HTTP_ERROR",
      });
    }

    const content = payload.message?.content;
    if (typeof content !== "string" || content.trim().length === 0) {
      throw new AiProviderError("Empty structured response from Ollama", {
        provider: "ollama",
        code: "INVALID_RESPONSE",
      });
    }

    try {
      return JSON.parse(content);
    } catch (cause) {
      throw new AiProviderError(
        "Malformed JSON in structured Ollama response",
        {
          provider: "ollama",
          code: "INVALID_RESPONSE",
          cause,
        },
      );
    }
  }

  async *streamChat(
    messages: AiMessage[],
    signal?: AbortSignal,
  ): AsyncGenerator<string, void, unknown> {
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
      const response = await this.request(
        "/api/chat",
        {
          model: this.model,
          messages,
          stream: true,
          options: {
            temperature: this.temperature,
            num_predict: this.numPredict,
            num_ctx: this.numCtx,
          },
        },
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
        const { content, done } = parseChatLine(line);
        if (content) yield content;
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
