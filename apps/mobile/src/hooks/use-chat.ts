import { useCallback, useEffect, useRef, useState } from "react";

import type { AgentActivityItem } from "@/components/beui/components/agent-activity";
import {
  type ChatMessage,
  type ChatThreadSummary,
  deleteChatThread,
  getChatThread,
  listChatThreads,
  streamChatMessage,
} from "@/services/chat";
import { formatTime } from "@/utils";

const createId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const completeSteps = (
  items: AgentActivityItem[] | undefined,
  exceptId?: string,
): AgentActivityItem[] =>
  (items ?? []).map((item) =>
    item.type === "step" && item.status === "active" && item.id !== exceptId
      ? { ...item, status: "complete" as const }
      : item,
  );

const mergeActivity = (
  current: AgentActivityItem[] | undefined,
  incoming: AgentActivityItem,
): AgentActivityItem[] => {
  const list =
    incoming.type === "search" ? completeSteps(current) : (current ?? []);
  const idx = list.findIndex((item) => item.id === incoming.id);
  return idx < 0
    ? [...list, incoming]
    : list.map((item, i) => (i === idx ? incoming : item));
};

export function useChat() {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isResponding, setIsResponding] = useState(false);

  const [threads, setThreads] = useState<ChatThreadSummary[]>([]);
  const [isLoadingThreads, setIsLoadingThreads] = useState(false);
  const [isLoadingThread, setIsLoadingThread] = useState(false);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [deletingThreadId, setDeletingThreadId] = useState<string | null>(null);

  const threadIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const threadsAbortRef = useRef<AbortController | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;

  const patchMessage = useCallback(
    (id: string, updater: (msg: ChatMessage) => ChatMessage) => {
      setMessages((prev) => prev.map((m) => (m.id === id ? updater(m) : m)));
    },
    [],
  );

  const finishResponse = useCallback(() => {
    abortRef.current = null;
    activeIdRef.current = null;
    setIsResponding(false);
  }, []);

  const refreshThreads = useCallback(async () => {
    threadsAbortRef.current?.abort();
    const controller = new AbortController();
    threadsAbortRef.current = controller;
    setIsLoadingThreads(true);
    setThreadsError(null);

    try {
      const list = await listChatThreads(controller.signal);
      if (controller.signal.aborted) return;
      setThreads(list);
    } catch (error) {
      if (controller.signal.aborted) return;
      setThreadsError(
        error instanceof Error && error.message
          ? error.message
          : "Não foi possível carregar o histórico de conversas.",
      );
    } finally {
      if (threadsAbortRef.current === controller) {
        threadsAbortRef.current = null;
        setIsLoadingThreads(false);
      }
    }
  }, []);

  useEffect(() => {
    void refreshThreads();
    return () => {
      abortRef.current?.abort();
      threadsAbortRef.current?.abort();
    };
  }, [refreshThreads]);

  const stopStreaming = useCallback(() => {
    const activeId = activeIdRef.current;
    abortRef.current?.abort();

    if (activeId) {
      patchMessage(activeId, (msg) => ({
        ...msg,
        content: msg.content.trim() || "Resposta interrompida.",
        status: "complete",
        interrupted: true,
        activities: completeSteps(msg.activities),
      }));
    }

    finishResponse();
  }, [finishResponse, patchMessage]);

  const startStream = useCallback(
    async (
      text: string,
      assistantId: string,
      options?: { regenerate?: boolean },
    ) => {
      const controller = new AbortController();
      abortRef.current = controller;
      activeIdRef.current = assistantId;
      setIsResponding(true);

      const updateAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
        if (!controller.signal.aborted) patchMessage(assistantId, updater);
      };

      const fail = (errorMessage: string) => {
        if (controller.signal.aborted) return;
        updateAssistant((msg) => ({
          ...msg,
          content: msg.content.trim()
            ? `${msg.content}\n\n_${errorMessage}_`
            : errorMessage,
          status: "error",
          activities: completeSteps(msg.activities),
        }));
        finishResponse();
      };

      try {
        await streamChatMessage(
          {
            message: text,
            ...(threadIdRef.current ? { threadId: threadIdRef.current } : {}),
            ...(options?.regenerate && threadIdRef.current
              ? { regenerate: true }
              : {}),
          },
          {
            onThread: (id) => {
              if (controller.signal.aborted) return;
              threadIdRef.current = id;
              setThreadId(id);
            },
            onActivity: (activity) =>
              updateAssistant((msg) => ({
                ...msg,
                activities: mergeActivity(msg.activities, activity),
              })),
            onDelta: (chunk) =>
              updateAssistant((msg) => ({
                ...msg,
                content: msg.content + chunk,
                activities: completeSteps(msg.activities),
              })),
            onSources: (sources) =>
              updateAssistant((msg) => ({ ...msg, sources })),
            onProducts: (recommendedProducts) =>
              updateAssistant((msg) => ({ ...msg, recommendedProducts })),
            onDone: () => {
              if (controller.signal.aborted) return;
              updateAssistant((msg) => ({
                ...msg,
                status: "complete",
                regenerating: false,
                activities: completeSteps(msg.activities),
              }));
              finishResponse();
              void refreshThreads();
            },
            onError: fail,
          },
          controller.signal,
        );
      } catch {
        fail(
          "Não foi possível obter resposta do assistente agora. Tente novamente em instantes.",
        );
      } finally {
        if (abortRef.current === controller) finishResponse();
      }
    },
    [finishResponse, patchMessage, refreshThreads],
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || activeIdRef.current || isLoadingThread) return;

      const time = formatTime(new Date());
      const assistantId = createId("assistant");

      setMessages((prev) => [
        ...prev,
        { id: createId("user"), role: "user", content: text, createdAt: time },
        {
          id: assistantId,
          role: "assistant",
          content: "",
          createdAt: time,
          status: "streaming",
          activities: [],
          sources: [],
          recommendedProducts: [],
        },
      ]);

      await startStream(text, assistantId);
    },
    [isLoadingThread, startStream],
  );

  const retryMessage = useCallback(
    async (assistantMessageId: string) => {
      if (activeIdRef.current || isLoadingThread) return;

      const current = messagesRef.current;
      const idx = current.findIndex(
        (m) => m.id === assistantMessageId && m.role === "assistant",
      );
      if (idx <= 0) return;

      const targetAssistant = current[idx];
      const userMsg = current[idx - 1];
      if (!targetAssistant || !userMsg || userMsg.role !== "user") return;

      const text = userMsg.content.trim();
      if (!text) return;

      const shouldRegenerate =
        (targetAssistant.status === "complete" && !targetAssistant.interrupted) ||
        Boolean(targetAssistant.regenerating);

      const assistantId = createId("assistant");

      setMessages([
        ...current.slice(0, idx),
        {
          id: assistantId,
          role: "assistant",
          content: "",
          createdAt: formatTime(new Date()),
          status: "streaming",
          regenerating: shouldRegenerate,
          activities: [],
          sources: [],
          recommendedProducts: [],
        },
      ]);

      await startStream(text, assistantId, { regenerate: shouldRegenerate });
    },
    [isLoadingThread, startStream],
  );

  const resetConversation = useCallback(() => {
    stopStreaming();
    setIsLoadingThread(false);
    threadIdRef.current = null;
    setThreadId(null);
    setMessages([]);
  }, [stopStreaming]);

  const loadThread = useCallback(
    async (targetThreadId: string): Promise<boolean> => {
      stopStreaming();
      const controller = new AbortController();
      abortRef.current = controller;
      setIsLoadingThread(true);
      setThreadsError(null);

      try {
        const detail = await getChatThread(targetThreadId, controller.signal);
        if (controller.signal.aborted || abortRef.current !== controller) {
          return false;
        }
        threadIdRef.current = detail.thread.id;
        setThreadId(detail.thread.id);
        setMessages(
          detail.messages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            createdAt: formatTime(new Date(m.createdAt)),
            status: m.role === "assistant" ? "complete" : undefined,
            sources: m.sources,
            recommendedProducts: m.products,
          })),
        );
        return true;
      } catch (error) {
        if (!controller.signal.aborted) {
          setThreadsError(
            error instanceof Error && error.message
              ? error.message
              : "Não foi possível abrir esta conversa.",
          );
        }
        return false;
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsLoadingThread(false);
        }
      }
    },
    [stopStreaming],
  );

  const removeThread = useCallback(
    async (targetThreadId: string): Promise<boolean> => {
      setDeletingThreadId(targetThreadId);
      setThreadsError(null);

      try {
        await deleteChatThread(targetThreadId);
        setThreads((prev) => prev.filter((item) => item.id !== targetThreadId));
        if (threadIdRef.current === targetThreadId) {
          resetConversation();
        }
        return true;
      } catch (error) {
        setThreadsError(
          error instanceof Error && error.message
            ? error.message
            : "Não foi possível apagar esta conversa.",
        );
        return false;
      } finally {
        setDeletingThreadId((current) =>
          current === targetThreadId ? null : current,
        );
      }
    },
    [resetConversation],
  );

  return {
    threadId,
    messages,
    isResponding,
    threads,
    isLoadingThreads,
    isLoadingThread,
    threadsError,
    deletingThreadId,
    sendMessage,
    retryMessage,
    stopStreaming,
    loadThread,
    removeThread,
    refreshThreads,
    resetConversation,
  };
}
