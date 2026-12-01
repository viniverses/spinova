import { useCallback, useEffect, useRef, useState } from "react";

import type { AgentActivityItem } from "@/components/beui/components/agent-activity";
import { type ChatMessage, streamChatMessage } from "@/services/chat";

const MAX_HISTORY_MESSAGES = 6;
const MAX_HISTORY_CONTENT_LENGTH = 8000;
const DELTA_FLUSH_MS = 32;

const createId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const formatTime = (date: Date) =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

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
  const list = completeSteps(current, incoming.id);
  const idx = list.findIndex((item) => item.id === incoming.id);
  if (idx < 0) return [...list, incoming];
  return list.map((item, i) => (i === idx ? incoming : item));
};

const buildValidHistory = (
  messages: ChatMessage[],
): Array<{ role: ChatMessage["role"]; content: string }> => {
  const pairs: Array<{ role: ChatMessage["role"]; content: string }> = [];

  for (let i = 0; i < messages.length - 1; i += 1) {
    const userMsg = messages[i];
    const assistantMsg = messages[i + 1];
    if (
      userMsg?.role === "user" &&
      assistantMsg?.role === "assistant" &&
      assistantMsg.status === "complete" &&
      !assistantMsg.interrupted &&
      userMsg.content.trim().length > 0 &&
      assistantMsg.content.trim().length > 0
    ) {
      pairs.push(
        {
          role: "user",
          content: userMsg.content.trim().slice(0, MAX_HISTORY_CONTENT_LENGTH),
        },
        {
          role: "assistant",
          content: assistantMsg.content
            .trim()
            .slice(0, MAX_HISTORY_CONTENT_LENGTH),
        },
      );
      i += 1;
    }
  }

  return pairs.slice(-MAX_HISTORY_MESSAGES);
};

export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isResponding, setIsResponding] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const pendingDeltaRef = useRef("");
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;

  const patchMessage = useCallback(
    (id: string, updater: (msg: ChatMessage) => ChatMessage) => {
      setMessages((prev) => prev.map((m) => (m.id === id ? updater(m) : m)));
    },
    [],
  );

  const flushPendingDeltas = useCallback(
    (assistantId: string) => {
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      const buffered = pendingDeltaRef.current;
      if (!buffered) return;
      pendingDeltaRef.current = "";
      patchMessage(assistantId, (msg) => ({
        ...msg,
        content: msg.content + buffered,
        activities: completeSteps(msg.activities),
      }));
    },
    [patchMessage],
  );

  const finishResponse = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    pendingDeltaRef.current = "";
    abortRef.current = null;
    activeIdRef.current = null;
    setIsResponding(false);
  }, []);

  useEffect(
    () => () => {
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
      abortRef.current?.abort();
    },
    [],
  );

  const stopStreaming = useCallback(() => {
    const activeId = activeIdRef.current;
    abortRef.current?.abort();

    if (activeId) {
      flushPendingDeltas(activeId);
      patchMessage(activeId, (msg) => ({
        ...msg,
        content: msg.content.trim() || "Resposta interrompida.",
        status: "complete",
        interrupted: true,
        activities: completeSteps(msg.activities),
      }));
    }

    finishResponse();
  }, [finishResponse, flushPendingDeltas, patchMessage]);

  const startStream = useCallback(
    async (
      text: string,
      historyMessages: ChatMessage[],
      assistantId: string,
    ) => {
      const controller = new AbortController();
      abortRef.current = controller;
      activeIdRef.current = assistantId;
      pendingDeltaRef.current = "";
      setIsResponding(true);

      const history = buildValidHistory(historyMessages);

      const updateAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
        if (!controller.signal.aborted) patchMessage(assistantId, updater);
      };

      const fail = (errorMessage: string) => {
        if (controller.signal.aborted) return;
        flushPendingDeltas(assistantId);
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
          { message: text, history },
          {
            onActivity: (activity) =>
              updateAssistant((msg) => ({
                ...msg,
                activities: mergeActivity(msg.activities, activity),
              })),
            onDelta: (chunk) => {
              if (controller.signal.aborted) return;
              pendingDeltaRef.current += chunk;
              if (!flushTimerRef.current) {
                flushTimerRef.current = setTimeout(() => {
                  if (!controller.signal.aborted) {
                    flushPendingDeltas(assistantId);
                  }
                }, DELTA_FLUSH_MS);
              }
            },
            onSources: (sources) =>
              updateAssistant((msg) => ({ ...msg, sources })),
            onProducts: (recommendedProducts) =>
              updateAssistant((msg) => ({ ...msg, recommendedProducts })),
            onDone: () => {
              if (controller.signal.aborted) return;
              flushPendingDeltas(assistantId);
              updateAssistant((msg) => ({
                ...msg,
                status: "complete",
                activities: completeSteps(msg.activities),
              }));
              finishResponse();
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
        if (abortRef.current === controller) {
          finishResponse();
        }
      }
    },
    [finishResponse, flushPendingDeltas, patchMessage],
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || activeIdRef.current) return;

      const now = new Date();
      const assistantId = createId("assistant");
      const priorMessages = messagesRef.current;

      setMessages((prev) => [
        ...prev,
        {
          id: createId("user"),
          role: "user",
          content: text,
          createdAt: formatTime(now),
        },
        {
          id: assistantId,
          role: "assistant",
          content: "",
          createdAt: formatTime(now),
          status: "streaming",
          activities: [],
          sources: [],
          recommendedProducts: [],
        },
      ]);

      await startStream(text, priorMessages, assistantId);
    },
    [startStream],
  );

  const retryMessage = useCallback(
    async (assistantMessageId: string) => {
      if (activeIdRef.current) return;

      const current = messagesRef.current;
      const idx = current.findIndex(
        (m) => m.id === assistantMessageId && m.role === "assistant",
      );
      if (idx <= 0) return;

      const userMsg = current[idx - 1];
      if (!userMsg || userMsg.role !== "user") return;

      const text = userMsg.content.trim();
      if (!text) return;

      const now = new Date();
      const assistantId = createId("assistant");
      const priorMessages = current.slice(0, idx - 1);

      setMessages([
        ...current.slice(0, idx),
        {
          id: assistantId,
          role: "assistant",
          content: "",
          createdAt: formatTime(now),
          status: "streaming",
          activities: [],
          sources: [],
          recommendedProducts: [],
        },
      ]);

      await startStream(text, priorMessages, assistantId);
    },
    [startStream],
  );

  const resetConversation = useCallback(() => {
    stopStreaming();
    setMessages([]);
  }, [stopStreaming]);

  return {
    messages,
    isResponding,
    sendMessage,
    retryMessage,
    stopStreaming,
    resetConversation,
  };
}
