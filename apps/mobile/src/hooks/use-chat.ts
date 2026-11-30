import { useCallback, useEffect, useRef, useState } from "react";

import type { AgentActivityItem } from "@/components/beui/components/agent-activity";
import {
  type ChatMessage,
  sendChatMessage,
} from "@/services/chat";

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

const INITIAL_THINKING_ACTIVITY: AgentActivityItem[] = [
  {
    id: "step-retrieve",
    type: "step",
    label: "Consultando base Spinova e histórico...",
    status: "active",
  },
];

export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isResponding, setIsResponding] = useState(false);

  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeAssistantIdRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;

  const clearStreamTimer = useCallback(() => {
    if (streamTimerRef.current) {
      clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearStreamTimer, [clearStreamTimer]);

  const stopStreaming = useCallback(() => {
    cancelledRef.current = true;
    clearStreamTimer();

    const activeId = activeAssistantIdRef.current;
    if (activeId) {
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === activeId
            ? {
                ...msg,
                content:
                  msg.content.trim().length > 0
                    ? msg.content
                    : "Resposta interrompida.",
                status: "complete",
              }
            : msg,
        ),
      );
      activeAssistantIdRef.current = null;
    }

    setIsResponding(false);
  }, [clearStreamTimer]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || isResponding) return;

      cancelledRef.current = false;
      clearStreamTimer();

      const now = new Date();
      const userMessage: ChatMessage = {
        id: createId("user"),
        role: "user",
        content: text,
        createdAt: formatTime(now),
      };

      const assistantId = createId("assistant");
      activeAssistantIdRef.current = assistantId;

      const placeholderAssistant: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        createdAt: formatTime(now),
        status: "streaming",
        activities: INITIAL_THINKING_ACTIVITY,
        sources: [],
        recommendedProducts: [],
      };

      const history = messagesRef.current.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setMessages((prev) => [...prev, userMessage, placeholderAssistant]);
      setIsResponding(true);

      try {
        const result = await sendChatMessage({
          message: text,
          history,
        });

        if (cancelledRef.current) return;

        // Update activity trace before streaming words
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantId
              ? {
                  ...msg,
                  activities: result.activities,
                }
              : msg,
          ),
        );

        // Smooth progressive text reveal so StreamingResponse feels alive
        const fullReply = result.reply;
        const words = fullReply.split(/(\s+)/);
        let cursor = 0;

        streamTimerRef.current = setInterval(() => {
          if (cancelledRef.current) {
            clearStreamTimer();
            return;
          }

          cursor = Math.min(words.length, cursor + 4);
          const partial = words.slice(0, cursor).join("");
          const done = cursor >= words.length;

          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantId
                ? {
                    ...msg,
                    content: partial,
                    status: done ? "complete" : "streaming",
                    sources: done ? result.sources : msg.sources,
                    recommendedProducts: done
                      ? result.recommendedProducts
                      : msg.recommendedProducts,
                  }
                : msg,
            ),
          );

          if (done) {
            clearStreamTimer();
            activeAssistantIdRef.current = null;
            setIsResponding(false);
          }
        }, 28);
      } catch {
        if (cancelledRef.current) return;

        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantId
              ? {
                  ...msg,
                  content:
                    "Não foi possível obter resposta do assistente agora. Tente novamente em instantes.",
                  status: "error",
                  activities: [],
                }
              : msg,
          ),
        );
        activeAssistantIdRef.current = null;
        setIsResponding(false);
      }
    },
    [clearStreamTimer, isResponding],
  );

  const resetConversation = useCallback(() => {
    stopStreaming();
    setMessages([]);
  }, [stopStreaming]);

  return {
    messages,
    isResponding,
    sendMessage,
    stopStreaming,
    resetConversation,
  };
}
