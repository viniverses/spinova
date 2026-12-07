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
  regenerating?: boolean;
  activities?: AgentActivityItem[];
  sources?: ChatSource[];
  recommendedProducts?: ChatRecommendedProduct[];
};

export type ChatThreadSummary = {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ChatThreadMessageDto = {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  sources: ChatSource[];
  products: ChatRecommendedProduct[];
};

export type SendChatMessageInput = {
  message: string;
  threadId?: string;
  regenerate?: boolean;
};

export type StreamChatCallbacks = {
  onThread?: (threadId: string) => void;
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

const buildChatUrl = (path: string): string =>
  `${apiBaseUrl.replace(/\/+$/, "")}${path}`;

const requestCredentials = (): "include" | "omit" =>
  Platform.OS === "web" ? "include" : "omit";

async function buildAuthHeaders(
  extra: Record<string, string>,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extra };
  if (Platform.OS !== "web") {
    const cookie = await authClient.getCookie();
    if (cookie) headers.Cookie = cookie;
  }
  return headers;
}

function extractHttpError(status: number, body: string): string {
  if (status === 401) {
    return "Sua sessão expirou. Faça login novamente para continuar.";
  }
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed.error?.message) return parsed.error.message;
  } catch {
    // non-JSON response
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
    case "thread":
      if (typeof payload.threadId === "string" && payload.threadId) {
        callbacks.onThread?.(payload.threadId);
      }
      return false;
    case "activity":
      if (payload.activity) {
        callbacks.onActivity?.(payload.activity as AgentActivityItem);
      }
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

export async function streamChatMessage(
  input: SendChatMessageInput,
  callbacks: StreamChatCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;

  const headers = await buildAuthHeaders({
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  });
  if (signal?.aborted) return;

  let response: Awaited<ReturnType<typeof fetch>>;
  try {
    response = await fetch(buildChatUrl("/chat/messages"), {
      method: "POST",
      headers,
      body: JSON.stringify(input),
      credentials: requestCredentials(),
      signal,
    });
  } catch {
    if (!signal?.aborted) {
      callbacks.onError?.(
        "Não foi possível conectar ao servidor do assistente. Verifique sua conexão.",
      );
    }
    return;
  }

  if (signal?.aborted) return;

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    if (!signal?.aborted) {
      callbacks.onError?.(extractHttpError(response.status, body));
    }
    return;
  }

  let finished = false;
  let sseBuffer = "";

  const flush = (isFinal: boolean) => {
    const { frames, remainder } = drainSseBuffer(sseBuffer, isFinal);
    sseBuffer = remainder;
    for (const frame of frames) {
      if (dispatchSseEvent(frame, callbacks)) {
        finished = true;
        break;
      }
    }
  };

  try {
    if (!response.body) {
      sseBuffer = await response.text();
      flush(true);
    } else {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const onAbort = () => void reader.cancel().catch(() => undefined);
      signal?.addEventListener("abort", onAbort, { once: true });

      try {
        while (!finished && !signal?.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          flush(false);
        }
        if (!finished && !signal?.aborted) {
          sseBuffer += decoder.decode();
          flush(true);
        }
      } finally {
        signal?.removeEventListener("abort", onAbort);
        reader.releaseLock();
      }
    }
  } catch {
    // Handled below if caller did not abort
  }

  if (!finished && !signal?.aborted) {
    callbacks.onError?.(STREAM_INTERRUPTED_MESSAGE);
  }
}

async function requestChatJson<T>(
  path: string,
  options: { method: "GET" | "DELETE"; signal?: AbortSignal },
): Promise<T> {
  const headers = await buildAuthHeaders({ Accept: "application/json" });
  const response = await fetch(buildChatUrl(path), {
    method: options.method,
    headers,
    credentials: requestCredentials(),
    signal: options.signal,
  });
  if (!response.ok) {
    throw new Error(
      extractHttpError(response.status, await response.text().catch(() => "")),
    );
  }
  return (await response.json()) as T;
}

export async function listChatThreads(
  signal?: AbortSignal,
): Promise<ChatThreadSummary[]> {
  const payload = await requestChatJson<{ threads: ChatThreadSummary[] }>(
    "/chat/threads",
    { method: "GET", signal },
  );
  return payload.threads;
}

export async function getChatThread(
  threadId: string,
  signal?: AbortSignal,
): Promise<{
  thread: ChatThreadSummary;
  messages: ChatThreadMessageDto[];
}> {
  return requestChatJson(`/chat/threads/${encodeURIComponent(threadId)}`, {
    method: "GET",
    signal,
  });
}

export async function deleteChatThread(
  threadId: string,
  signal?: AbortSignal,
): Promise<void> {
  await requestChatJson(`/chat/threads/${encodeURIComponent(threadId)}`, {
    method: "DELETE",
    signal,
  });
}
