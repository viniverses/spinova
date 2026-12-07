import { memo, useCallback } from "react";
import { Platform, Share, Text, View } from "react-native";

import { AgentActivity } from "@/components/beui/components/agent-activity";
import type { CitationItem } from "@/components/beui/components/citations";
import { ThinkingShimmer } from "@/components/beui/components/loading-states";
import {
  Message,
  MessageContent,
  MessageFooter,
  MessageHeader,
} from "@/components/beui/components/message";
import {
  MessageBubble,
  MessageBubbleText,
} from "@/components/beui/components/message-bubble";
import { StreamingResponse } from "@/components/beui/components/streaming-response";
import type { ChatMessage } from "@/services/chat";
import { ChatMarkdown } from "./chat-markdown";
import { ChatProductShelf } from "./chat-product-shelf";
import { VinylCuratorAvatar } from "./vinyl-curator-avatar";

export type ChatMessageRowProps = {
  message: ChatMessage;
  onOpenSource: (item: CitationItem) => void;
  onRetry?: (messageId: string) => void;
};

async function copyOrShareText(text: string): Promise<boolean> {
  try {
    if (
      Platform.OS === "web" &&
      typeof navigator !== "undefined" &&
      navigator.clipboard?.writeText
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }

    const result = await Share.share({ message: text });
    return result.action !== Share.dismissedAction;
  } catch {
    return false;
  }
}

export const ChatMessageRow = memo(function ChatMessageRow({
  message,
  onOpenSource,
  onRetry,
}: ChatMessageRowProps) {
  const handleCopy = useCallback(
    () => copyOrShareText(message.content),
    [message.content],
  );
  const handleRetry = useCallback(
    () => onRetry?.(message.id),
    [message.id, onRetry],
  );

  if (message.role === "user") {
    return (
      <Message from="user" animateIn>
        <MessageContent>
          <MessageBubble variant="solid" position="single">
            <MessageBubbleText className="font-golos text-[15px] leading-6">
              {message.content}
            </MessageBubbleText>
          </MessageBubble>
          <MessageFooter>{message.createdAt}</MessageFooter>
        </MessageContent>
      </Message>
    );
  }

  const isStreaming = message.status === "streaming";
  const hasActivities = (message.activities?.length ?? 0) > 0;
  const hasActiveStep =
    message.activities?.some(
      (item) => item.type === "step" && item.status === "active",
    ) ?? false;
  const hasText = message.content.trim().length > 0;

  return (
    <Message from="assistant" animateIn>
      <View className="pt-0.5">
        <VinylCuratorAvatar size={28} spinning={isStreaming} />
      </View>

      <MessageContent className="min-w-0 flex-1">
        <MessageHeader>
          <Text className="font-golos-semibold text-[11px] text-white/80">
            Curador Spinova
          </Text>
          <Text className="font-golos text-[11px] text-muted">
            {message.createdAt}
          </Text>
        </MessageHeader>

        {hasActivities ? (
          <AgentActivity
            items={message.activities ?? []}
            status={isStreaming && (!hasText || hasActiveStep) ? "working" : "complete"}
            activeLabel="Consultando base Spinova…"
            summary="Base Spinova consultada"
            collapseOnComplete
            className="mt-1 mb-1.5"
          />
        ) : null}

        {isStreaming && !hasText ? (
          <View className="py-1">
            <ThinkingShimmer>Preparando resposta…</ThinkingShimmer>
          </View>
        ) : (
          <StreamingResponse
            status={message.status ?? "complete"}
            sources={message.sources}
            onOpenSource={onOpenSource}
            onCopy={handleCopy}
            onRetry={onRetry ? handleRetry : undefined}
            announce={false}
          >
            <ChatMarkdown content={message.content} />
          </StreamingResponse>
        )}

        {message.status !== "error" &&
        !message.interrupted &&
        (message.recommendedProducts?.length ?? 0) > 0 ? (
          <ChatProductShelf products={message.recommendedProducts ?? []} />
        ) : null}
      </MessageContent>
    </Message>
  );
});
