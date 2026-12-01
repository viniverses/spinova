import { fetch } from "expo/fetch";
import { Platform } from "react-native";

import type { AgentActivityItem } from "@/components/beui/components/agent-activity";
import type { CitationItem } from "@/components/beui/components/citations";
import type { StreamingResponseStatus } from "@/components/beui/components/streaming-response";
import { apiBaseUrl } from "@/lib/api-base-url";
import { authClient } from "@/lib/auth-client";
import { drainSseBuffer, type ParsedSseFrame } from "@/lib/sse-parser";
import type { ProductCatalogItem } from "./products";

export type ChatRole = "user" | "assistant";

export type ChatSource = CitationItem & {
  helpTopicId?: string;
};

export type ChatRecommendedProduct = ProductCatalogItem;

export type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  status?: StreamingResponseStatus;
  interrupted?: boolean;
  activities?: AgentActivityItem[];
  sources?: ChatSource[];
  recommendedProducts?: ChatRecommendedProduct[];
};

export type SendChatMessageInput = {
  message: string;
  history: Array<{ role: ChatRole; content: string }>;
};

export type StreamChatCallbacks = {
  onActivity?: (activity: AgentActivityItem) => void;
  onDelta?: (chunk: string) => void;
  onSources?: (sources: ChatSource[]) => void;
  onProducts?: (products: ChatRecommendedProduct[]) => void;
  onDone?: () => void;
  onError?: (message: string) => void;
};

const DEFAULT_ERROR_MESSAGE =
  "Não foi possível obter resposta do assistente agora. Tente novamente em instantes.";
const STREAM_INTERRUPTED_MESSAGE =
  "A conexão com o assistente foi interrompida durante a resposta.";
const STREAM_INACTIVITY_TIMEOUT_MS = 65_000;

function extractHttpError(status: number, body: string): string {
  if (status === 401) {
    return "Sua sessão expirou. Faça login novamente para continuar.";
  }

  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed.error?.message) return parsed.error.message;
  } catch {
    // Ignore non-JSON error responses
  }

  return DEFAULT_ERROR_MESSAGE;
}

function dispatchSseEvent(
  frame: ParsedSseFrame,
  callbacks: StreamChatCallbacks,
): boolean {
  if (typeof frame.data !== "object" || frame.data === null) return false;
  const payload = frame.data as Record<string, unknown>;

  switch (frame.event) {
    case "activity":
      if (payload.activity) callbacks.onActivity?.(payload.activity as AgentActivityItem);
      return false;
    case "delta":
      if (typeof payload.content === "string" && payload.content) {
        callbacks.onDelta?.(payload.content);
      }
      return false;
    case "sources":
      if (Array.isArray(payload.sources)) {
        callbacks.onSources?.(payload.sources as ChatSource[]);
      }
      return false;
    case "products":
      if (Array.isArray(payload.products)) {
        callbacks.onProducts?.(payload.products as ChatRecommendedProduct[]);
      }
      return false;
    case "done":
      callbacks.onDone?.();
      return true;
    case "error":
      callbacks.onError?.(
        typeof payload.message === "string" ? payload.message : DEFAULT_ERROR_MESSAGE,
      );
      return true;
    default:
      return false;
  }
}

async function consumeSseResponse(
  response: Awaited<ReturnType<typeof fetch>>,
  callbacks: StreamChatCallbacks,
  onActivity: () => void,
  signal?: AbortSignal,
): Promise<boolean> {
  let finished = false;
  let receivedDelta = false;
  let sseBuffer = "";

  const wrappedCallbacks: StreamChatCallbacks = {
    ...callbacks,
    onDelta: (chunk) => {
      if (chunk.trim().length > 0) receivedDelta = true;
      callbacks.onDelta?.(chunk);
    },
  };

  const flush = (isFinal: boolean) => {
    const { frames, remainder } = drainSseBuffer(sseBuffer, isFinal);
    sseBuffer = remainder;
    for (const frame of frames) {
      if (dispatchSseEvent(frame, wrappedCallbacks)) {
        finished = true;
        break;
      }
    }
  };

  if (!response.body) {
    sseBuffer = await response.text();
    onActivity();
    flush(true);
  } else {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let completed = false;
    const onAbort = () => {
      void reader.cancel().catch(() => undefined);
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      while (!finished) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => undefined);
          return finished;
        }
        const { value, done } = await reader.read();
        if (done) {
          completed = true;
          break;
        }
        onActivity();
        sseBuffer += decoder.decode(value, { stream: true });
        flush(false);
        if (finished) {
          await reader.cancel().catch(() => undefined);
          break;
        }
      }
      if (!finished && !signal?.aborted) {
        sseBuffer += decoder.decode();
        flush(true);
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (!completed) {
        await reader.cancel().catch(() => undefined);
      }
      reader.releaseLock();
    }
  }

  if (!finished && !signal?.aborted) {
    finished = true;
    callbacks.onError?.(
      receivedDelta ? STREAM_INTERRUPTED_MESSAGE : DEFAULT_ERROR_MESSAGE,
    );
  }

  return finished;
}

export async function streamChatMessage(
  input: SendChatMessageInput,
  callbacks: StreamChatCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };

  if (Platform.OS !== "web") {
    const cookie = await authClient.getCookie();
    if (signal?.aborted) return;
    if (cookie) headers.Cookie = cookie;
  }

  const requestController = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const resetTimer = () => {
    clearTimeout(timer);
    if (!requestController.signal.aborted) {
      timer = setTimeout(() => {
        timedOut = true;
        requestController.abort();
      }, STREAM_INACTIVITY_TIMEOUT_MS);
    }
  };

  const onExternalAbort = () => requestController.abort();
  signal?.addEventListener("abort", onExternalAbort, { once: true });
  resetTimer();

  try {
    let response: Awaited<ReturnType<typeof fetch>>;
    try {
      response = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/chat/messages`, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
        credentials: Platform.OS === "web" ? "include" : "omit",
        signal: requestController.signal,
      });
    } catch {
      if (!signal?.aborted) {
        callbacks.onError?.(
          timedOut
            ? "O assistente demorou demais para responder. Tente novamente em instantes."
            : "Não foi possível conectar ao servidor do assistente. Verifique sua conexão.",
        );
      }
      return;
    }

    resetTimer();
    if (signal?.aborted) return;

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      if (!signal?.aborted) {
        callbacks.onError?.(extractHttpError(response.status, body));
      }
      return;
    }

    let terminalEventDispatched = false;
    const trackedCallbacks: StreamChatCallbacks = {
      ...callbacks,
      onDone: () => {
        terminalEventDispatched = true;
        callbacks.onDone?.();
      },
      onError: (message) => {
        terminalEventDispatched = true;
        callbacks.onError?.(message);
      },
    };

    try {
      await consumeSseResponse(
        response,
        trackedCallbacks,
        resetTimer,
        requestController.signal,
      );
    } catch {
      // Handled below if no terminal event was dispatched and caller did not abort
    }

    if (!signal?.aborted && !terminalEventDispatched) {
      callbacks.onError?.(
        timedOut
          ? "O assistente demorou demais para responder. Tente novamente em instantes."
          : STREAM_INTERRUPTED_MESSAGE,
      );
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}
