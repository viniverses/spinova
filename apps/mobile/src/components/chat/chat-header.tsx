import { Ionicons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { useReducedMotionPreference } from "@/components/beui/hooks/use-reduced-motion";
import { SPRING_PRESS } from "@/components/beui/styles/motion";
import { VinylCuratorAvatar } from "@/components/chat/vinyl-curator-avatar";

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

export type ChatHeaderProps = {
  isResponding: boolean;
  statusSubtitle: string;
  hasMessages: boolean;
  onBack: () => void;
  onOpenThreads: () => void;
  onNewConversation: () => void;
};

export function ChatHeader({
  isResponding,
  statusSubtitle,
  hasMessages,
  onBack,
  onOpenThreads,
  onNewConversation,
}: ChatHeaderProps) {
  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      className="border-b border-white/10 bg-black"
    >
      <View className="w-full max-w-3xl self-center flex-row items-center justify-between px-4 py-3">
        <View className="min-w-0 flex-1 flex-row items-center gap-3">
          <TactileHeaderButton
            onPress={onBack}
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
            onPress={onOpenThreads}
            accessibilityLabel="Histórico de conversas"
            className="h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-surface-base"
          >
            <Ionicons name="time-outline" size={18} color="#FFFFFF" />
          </TactileHeaderButton>

          {hasMessages ? (
            <TactileHeaderButton
              onPress={onNewConversation}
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
  );
}
