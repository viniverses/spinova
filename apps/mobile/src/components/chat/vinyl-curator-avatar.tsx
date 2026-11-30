import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";

import { useReducedMotionPreference } from "@/components/beui/hooks/use-reduced-motion";
import { colors } from "@/lib/theme";

export type VinylCuratorAvatarProps = {
  size?: number;
  spinning?: boolean;
};

/**
 * Spinova's signature AI curator mark: an analog vinyl disc with fine grooves
 * and a crimson center label that gently spins while the assistant is working.
 */
export function VinylCuratorAvatar({
  size = 32,
  spinning = false,
}: VinylCuratorAvatarProps) {
  const reducedMotion = useReducedMotionPreference();
  const rotation = useSharedValue(0);

  useEffect(() => {
    if (spinning && !reducedMotion) {
      rotation.value = withRepeat(
        withTiming(rotation.value + 360, {
          duration: 3200,
          easing: Easing.linear,
        }),
        -1,
        false,
      );
      return;
    }

    cancelAnimation(rotation);
  }, [spinning, reducedMotion, rotation]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value % 360}deg` }],
  }));

  return (
    <View
      style={{ width: size, height: size }}
      className="items-center justify-center rounded-full"
      accessible={false}
    >
      <Animated.View style={animatedStyle}>
        <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
          {/* Outer vinyl disc */}
          <Circle
            cx="18"
            cy="18"
            r="17"
            fill="#171518"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="1"
          />
          {/* Subtle analog grooves */}
          <Circle
            cx="18"
            cy="18"
            r="13.5"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="0.75"
          />
          <Circle
            cx="18"
            cy="18"
            r="10.5"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="0.75"
          />
          {/* Spinova crimson center label */}
          <Circle cx="18" cy="18" r="6.2" fill={colors.primary.DEFAULT} />
          {/* Spindle hole */}
          <Circle cx="18" cy="18" r="1.8" fill="#000000" />
        </Svg>
      </Animated.View>
    </View>
  );
}
