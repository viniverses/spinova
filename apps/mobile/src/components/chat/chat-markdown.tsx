import { Fragment, memo, useMemo } from "react";
import { Linking, Platform, Text, View } from "react-native";

import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from "@/lib/markdown-parser";

const MONO_FONT = Platform.select({
  ios: "Menlo",
  default: "monospace",
});

const InlineMarkdownText = memo(function InlineMarkdownText({
  text,
  className = "font-golos text-[15px] leading-6 text-foreground",
}: {
  text: string;
  className?: string;
}) {
  const tokens = useMemo(() => parseInlineMarkdown(text), [text]);

  return (
    <Text className={className} selectable>
      {tokens.map((token, idx) => {
        const key = `${token.type}-${idx}`;
        switch (token.type) {
          case "bold":
            return (
              <Text key={key} className="font-golos-semibold text-white">
                {token.value}
              </Text>
            );
          case "italic":
            return (
              <Text key={key} className="italic text-white/90">
                {token.value}
              </Text>
            );
          case "code":
            return (
              <Text
                key={key}
                style={{ fontFamily: MONO_FONT }}
                className="rounded bg-surface-elevated px-1.5 text-[13px] text-white"
              >
                {` ${token.value} `}
              </Text>
            );
          case "link":
            return (
              <Text
                key={key}
                accessibilityRole="link"
                onPress={() => void Linking.openURL(token.url)}
                className="font-golos-semibold text-primary underline"
              >
                {token.label}
              </Text>
            );
          default:
            return <Fragment key={key}>{token.value}</Fragment>;
        }
      })}
    </Text>
  );
});

const HEADING_CLASSES = {
  1: "font-sans text-lg font-bold text-white mt-1",
  2: "font-sans text-base font-bold text-white mt-1",
  3: "font-sans text-sm font-bold text-white mt-0.5",
} as const;

export const ChatMarkdown = memo(function ChatMarkdown({
  content,
}: {
  content: string;
}) {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);
  if (blocks.length === 0) return null;

  return (
    <View className="gap-2.5">
      {blocks.map((block, index) => {
        const key = `${block.type}-${index}`;
        switch (block.type) {
          case "heading":
            return (
              <InlineMarkdownText
                key={key}
                text={block.content}
                className={HEADING_CLASSES[block.level]}
              />
            );
          case "ul":
            return (
              <View key={key} className="gap-1.5 pl-1">
                {block.items.map((item, itemIdx) => (
                  <View
                    key={`${key}-${itemIdx}`}
                    className="flex-row items-start gap-2.5"
                  >
                    <View className="mt-2.5 h-1.5 w-1.5 rounded-full bg-primary" />
                    <View className="flex-1">
                      <InlineMarkdownText text={item} />
                    </View>
                  </View>
                ))}
              </View>
            );
          case "ol":
            return (
              <View key={key} className="gap-1.5 pl-1">
                {block.items.map((item, itemIdx) => (
                  <View
                    key={`${key}-${itemIdx}`}
                    className="flex-row items-start gap-2"
                  >
                    <Text className="min-w-[18px] font-golos-semibold text-sm leading-6 text-primary">
                      {item.index}.
                    </Text>
                    <View className="flex-1">
                      <InlineMarkdownText text={item.content} />
                    </View>
                  </View>
                ))}
              </View>
            );
          default:
            return <InlineMarkdownText key={key} text={block.content} />;
        }
      })}
    </View>
  );
});
