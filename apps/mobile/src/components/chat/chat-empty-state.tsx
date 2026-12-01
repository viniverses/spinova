import { Ionicons } from "@expo/vector-icons";
import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { useReducedMotionPreference } from "@/components/beui/hooks/use-reduced-motion";
import { EASE_OUT, SPRING_PRESS } from "@/components/beui/styles/motion";
import { CHAT_QUICK_PROMPTS, type ChatQuickPrompt } from "./chat-prompts";
import { VinylCuratorAvatar } from "./vinyl-curator-avatar";

const STAGGER_DELAYS = [0, 45, 85, 120] as const;

function QuickPromptCard({
  item,
  index,
  onSelect,
}: {
  item: ChatQuickPrompt;
  index: number;
  onSelect: (prompt: string) => void;
}) {
  const reducedMotion = useReducedMotionPreference();
  const enter = useSharedValue(reducedMotion ? 1 : 0);
  const pressScale = useSharedValue(1);

  useEffect(() => {
    if (reducedMotion) {
      enter.value = 1;
      return;
    }
    const delay = STAGGER_DELAYS[index] ?? 120;
    enter.value = withDelay(
      delay,
      withTiming(1, { duration: 240, easing: EASE_OUT }),
    );
  }, [enter, index, reducedMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    const p = enter.value;
    return {
      opacity: p,
      transform: [
        { translateY: (1 - p) * 8 },
        { scale: (0.96 + p * 0.04) * pressScale.value },
      ],
    };
  });

  return (
    <Pressable
      onPress={() => onSelect(item.prompt)}
      onPressIn={() => {
        if (!reducedMotion) pressScale.value = withSpring(0.97, SPRING_PRESS);
      }}
      onPressOut={() => {
        pressScale.value = withSpring(1, SPRING_PRESS);
      }}
      accessibilityRole="button"
      accessibilityLabel={item.label}
    >
      <Animated.View style={animatedStyle}>
        <View className="flex-row items-center gap-3.5 rounded-2xl border border-white/10 bg-surface-base px-4 py-3.5">
          <View className="h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15">
            <Ionicons name={item.icon} size={18} color="#E14842" />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="font-sans text-sm font-bold text-white">
              {item.label}
            </Text>
            <Text className="mt-0.5 font-golos text-xs text-muted">
              {item.description}
            </Text>
          </View>
          <Ionicons name="arrow-forward" size={16} color="#777179" />
        </View>
      </Animated.View>
    </Pressable>
  );
}

export function ChatEmptyState({
  onSelectPrompt,
}: {
  onSelectPrompt: (prompt: string) => void;
}) {
  return (
    <View className="w-full max-w-xl flex-1 justify-center self-center px-1 py-6">
      <View className="items-center px-4">
        <View className="mb-4 rounded-full border border-white/10 bg-surface-base p-2">
          <VinylCuratorAvatar size={52} spinning={false} />
        </View>
        <Text className="text-center font-sans text-2xl font-bold text-white">
          Curador Spinova
        </Text>
        <Text className="mt-2 max-w-md text-center font-golos text-sm leading-5 text-muted">
          Tire dúvidas sobre entregas, pré-vendas e cuidados com vinil, ou peça
          sugestões para a sua coleção.
        </Text>
      </View>

      <View className="mt-8 gap-2.5">
        {CHAT_QUICK_PROMPTS.map((item, index) => (
          <QuickPromptCard
            key={item.id}
            item={item}
            index={index}
            onSelect={onSelectPrompt}
          />
        ))}
      </View>
    </View>
  );
}
