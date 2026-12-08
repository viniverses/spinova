import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import type { CitationItem } from "@/components/beui/components/citations";
import { MessageGroup } from "@/components/beui/components/message";
import {
  MessageScroller,
  type MessageScrollerHandle,
} from "@/components/beui/components/message-scroller";
import {
  type PromptAction,
  PromptInput,
} from "@/components/beui/components/prompt-input";
import { useReducedMotionPreference } from "@/components/beui/hooks/use-reduced-motion";
import { SPRING_PRESS } from "@/components/beui/styles/motion";
import { ChatEmptyState } from "@/components/chat/chat-empty-state";
import { ChatMessageRow } from "@/components/chat/chat-message-row";
import {
  CHAT_PROMPT_BY_ID,
  CHAT_QUICK_PROMPTS,
} from "@/components/chat/chat-prompts";
import { ChatThreadsSheet } from "@/components/chat/chat-threads-sheet";
import { VinylCuratorAvatar } from "@/components/chat/vinyl-curator-avatar";
import { useChat } from "@/hooks/use-chat";
import type { ChatSource } from "@/services/chat";

function TactileHeaderButton({
  onPress,
  accessibilityLabel,
  className,
  children,
}: {
  onPress: () => void;
  accessibilityLabel: string;
  className: string;
  children: ReactNode;
}) {
  const reducedMotion = useReducedMotionPreference();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => {
        if (!reducedMotion) scale.value = withSpring(0.95, SPRING_PRESS);
      }}
      onPressOut={() => {
        scale.value = withSpring(1, SPRING_PRESS);
      }}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      className="shrink-0"
    >
      <Animated.View style={animatedStyle}>
        <View className={className}>{children}</View>
      </Animated.View>
    </Pressable>
  );
}

const COMPOSER_ACTIONS: PromptAction[] = [
  ...CHAT_QUICK_PROMPTS.map((item) => ({
    value: item.id,
    label: item.label,
    description: item.description,
    icon: (
      <Ionicons
        name={item.icon}
        size={16}
        color={item.accent ? "#E14842" : "#FFFFFF"}
      />
    ),
  })),
  {
    value: "orders",
    label: "Status do último pedido",
    description: "Acompanhe sua compra mais recente",
    icon: <Ionicons name="receipt-outline" size={16} color="#FFFFFF" />,
  },
];

const ACTION_PROMPTS: Record<string, string> = {
  ...CHAT_PROMPT_BY_ID,
  orders: "Qual o status do meu último pedido?",
};

export default function ChatScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollerRef = useRef<MessageScrollerHandle>(null);
  const [draft, setDraft] = useState("");
  const [isThreadsOpen, setIsThreadsOpen] = useState(false);

  const {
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
  } = useChat();

  const hasMessages = messages.length > 0;

  const handleOpenThreads = useCallback(() => {
    Keyboard.dismiss();
    setIsThreadsOpen(true);
    void refreshThreads();
  }, [refreshThreads]);

  const handleCloseThreads = useCallback(() => {
    setIsThreadsOpen(false);
  }, []);

  const handleSelectThread = useCallback(
    async (targetId: string) => {
      setIsThreadsOpen(false);
      if (targetId === threadId) return;
      const loaded = await loadThread(targetId);
      if (loaded) {
        requestAnimationFrame(() => {
          scrollerRef.current?.scrollToEnd(false);
        });
      }
    },
    [loadThread, threadId],
  );

  const handleNewThread = useCallback(() => {
    setIsThreadsOpen(false);
    resetConversation();
  }, [resetConversation]);

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/home");
    }
  }, [router]);

  const handleSubmit = useCallback(
    (text: string) => {
      if (isResponding || isLoadingThread || !text.trim()) return;
      setDraft("");
      void sendMessage(text);
      requestAnimationFrame(() => {
        scrollerRef.current?.scrollToEnd(true);
      });
    },
    [isLoadingThread, isResponding, sendMessage],
  );

  const handleRetry = useCallback(
    (messageId: string) => {
      if (isResponding || isLoadingThread) return;
      void retryMessage(messageId);
      requestAnimationFrame(() => {
        scrollerRef.current?.scrollToEnd(true);
      });
    },
    [isLoadingThread, isResponding, retryMessage],
  );

  const handleQuickAction = useCallback(
    (actionValue: string) => {
      const prompt = ACTION_PROMPTS[actionValue];
      if (!prompt) return;
      handleSubmit(prompt);
    },
    [handleSubmit],
  );

  const handleOpenSource = useCallback(
    (item: CitationItem) => {
      const source = item as ChatSource;
      if (source.helpTopicId) {
        router.push({
          pathname: "/help/[id]",
          params: { id: source.helpTopicId },
        });
      }
    },
    [router],
  );

  const statusSubtitle = useMemo(() => {
    if (!isResponding) return "Catálogo, dicas e seu histórico";

    const activeMessage = [...messages]
      .reverse()
      .find((m) => m.role === "assistant" && m.status === "streaming");

    const activeStep = [...(activeMessage?.activities ?? [])]
      .reverse()
      .find(
        (item) =>
          item.type === "step" &&
          item.status === "active" &&
          typeof item.label === "string" &&
          item.label.trim().length > 0,
      );

    if (
      activeStep &&
      activeStep.type === "step" &&
      typeof activeStep.label === "string"
    ) {
      return activeStep.label;
    }

    if ((activeMessage?.content.trim().length ?? 0) > 0) {
      return "Respondendo…";
    }

    return "Pensando…";
  }, [isResponding, messages]);

  return (
    <View className="flex-1 bg-black">
      <StatusBar style="light" />

      {/* Custom slim header */}
      <SafeAreaView
        edges={["top", "left", "right"]}
        className="border-b border-white/10 bg-black"
      >
        <View className="w-full max-w-3xl self-center flex-row items-center justify-between px-4 py-3">
          <View className="min-w-0 flex-1 flex-row items-center gap-3">
            <TactileHeaderButton
              onPress={handleBack}
              accessibilityLabel="Voltar"
              className="h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-surface-base"
            >
              <Ionicons name="chevron-back" size={20} color="#FFFFFF" />
            </TactileHeaderButton>

            <VinylCuratorAvatar size={34} spinning={isResponding} />

            <View className="min-w-0 flex-1">
              <Text
                numberOfLines={1}
                className="font-sans text-base font-bold text-white"
              >
                Curador Spinova
              </Text>
              <View className="mt-0.5 flex-row items-center gap-1.5">
                <View
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    isResponding ? "bg-primary" : "bg-success"
                  }`}
                />
                <Text
                  numberOfLines={1}
                  className="font-golos text-xs text-muted"
                >
                  {statusSubtitle}
                </Text>
              </View>
            </View>
          </View>

          <View className="ml-3 flex-row items-center gap-2">
            <TactileHeaderButton
              onPress={handleOpenThreads}
              accessibilityLabel="Histórico de conversas"
              className="h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-surface-base"
            >
              <Ionicons name="time-outline" size={18} color="#FFFFFF" />
            </TactileHeaderButton>

            {hasMessages ? (
              <TactileHeaderButton
                onPress={resetConversation}
                accessibilityLabel="Nova conversa"
                className="h-9 flex-row items-center justify-center gap-1.5 rounded-full border border-white/15 bg-surface-base px-3.5"
              >
                <Ionicons name="add" size={16} color="#FFFFFF" />
                <Text className="font-golos-semibold text-xs text-white">
                  Nova
                </Text>
              </TactileHeaderButton>
            ) : null}
          </View>
        </View>
      </SafeAreaView>

      <KeyboardAvoidingView
        className="flex-1"
        enabled={Platform.OS !== "web"}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        {isLoadingThread ? (
          <View className="flex-1 items-center justify-center gap-3 px-6">
            <ActivityIndicator size="small" color="#E14842" />
            <Text className="font-golos text-sm text-muted">
              Carregando conversa…
            </Text>
          </View>
        ) : !hasMessages ? (
          <MessageScroller
            ref={scrollerRef}
            className="flex-1"
            contentContainerStyle={{ flexGrow: 1 }}
            contentClassName="w-full max-w-3xl flex-1 self-center px-4 pb-4"
            showsVerticalScrollIndicator={false}
          >
            <ChatEmptyState onSelectPrompt={handleSubmit} />
          </MessageScroller>
        ) : (
          <MessageScroller
            ref={scrollerRef}
            className="flex-1"
            contentClassName="w-full max-w-3xl self-center px-4 pt-4 pb-6"
            showsVerticalScrollIndicator={false}
            followOutput
            busy={isResponding}
            messageCount={messages.length}
            jumpLabel="Ir para o fim"
            label="Conversa com o Curador Spinova"
          >
            <MessageGroup spacing="default">
              {messages.map((msg, index) => (
                <ChatMessageRow
                  key={msg.id}
                  message={msg}
                  onOpenSource={handleOpenSource}
                  onRetry={
                    !isResponding &&
                    msg.role === "assistant" &&
                    index === messages.length - 1
                      ? handleRetry
                      : undefined
                  }
                />
              ))}
            </MessageGroup>
          </MessageScroller>
        )}

        {/* Docked beUI PromptInput */}
        <View
          className="border-t border-white/10 bg-black px-4 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 12) }}
        >
          <View className="w-full max-w-3xl self-center">
            <PromptInput
              value={draft}
              onValueChange={setDraft}
              onSubmit={handleSubmit}
              loading={isResponding}
              onStop={stopStreaming}
              restoreOnStop={false}
              actions={COMPOSER_ACTIONS}
              onAction={handleQuickAction}
              placeholder="Pergunte sobre vinis, entregas ou sugestões…"
              accessibilityLabel="Mensagem para o Curador Spinova"
              maxLength={2000}
              className="border-white/15 bg-surface-base"
            />
          </View>
        </View>
      </KeyboardAvoidingView>

      <ChatThreadsSheet
        visible={isThreadsOpen}
        threads={threads}
        activeThreadId={threadId}
        isLoading={isLoadingThreads}
        error={threadsError}
        deletingThreadId={deletingThreadId}
        onClose={handleCloseThreads}
        onSelectThread={(id) => void handleSelectThread(id)}
        onDeleteThread={(id) => void removeThread(id)}
        onNewThread={handleNewThread}
        onRetry={() => void refreshThreads()}
      />
    </View>
  );
}
