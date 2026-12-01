import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useReducedMotionPreference } from "@/components/beui/hooks/use-reduced-motion";
import { SPRING_PRESS } from "@/components/beui/styles/motion";
import type { ChatRecommendedProduct } from "@/services/chat";
import { formatCurrency } from "@/utils/format";

const EDITION_LABEL: Record<ChatRecommendedProduct["edition"], string> = {
  standard: "Standard",
  deluxe: "Deluxe",
  colored: "Colorido",
};

function ChatProductCard({ product }: { product: ChatRecommendedProduct }) {
  const router = useRouter();
  const reducedMotion = useReducedMotionPreference();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePress = () => {
    router.push({ pathname: "/product/[id]", params: { id: product.id } });
  };

  const hasPromo =
    product.compareAtPrice !== null &&
    Number(product.compareAtPrice) > Number(product.price);

  return (
    <Pressable
      onPress={handlePress}
      onPressIn={() => {
        if (!reducedMotion) scale.value = withSpring(0.97, SPRING_PRESS);
      }}
      onPressOut={() => {
        scale.value = withSpring(1, SPRING_PRESS);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${product.title} de ${product.artist.name}${
        product.inStock ? "" : ", esgotado"
      }`}
    >
      <Animated.View style={[animatedStyle, { width: 156 }]}>
        <View className="overflow-hidden rounded-2xl border border-white/10 bg-surface-base">
          <View className="aspect-square w-full bg-surface-elevated">
            {product.image?.url ? (
              <Image
                source={{ uri: product.image.url }}
                contentFit="cover"
                style={{ width: "100%", height: "100%" }}
                transition={180}
              />
            ) : (
              <View className="flex-1 items-center justify-center">
                <Ionicons name="disc-outline" size={32} color="#777179" />
              </View>
            )}

            {product.edition !== "standard" ? (
              <View className="absolute left-2 top-2 rounded-full bg-black/75 px-2 py-0.5">
                <Text className="font-golos-semibold text-[10px] text-white">
                  {EDITION_LABEL[product.edition]}
                </Text>
              </View>
            ) : null}

            {!product.inStock ? (
              <View className="absolute bottom-2 left-2 rounded-full bg-black/75 px-2 py-0.5">
                <Text className="font-golos-semibold text-[10px] text-white">
                  Esgotado
                </Text>
              </View>
            ) : null}
          </View>

          <View className="p-3">
            <Text
              numberOfLines={1}
              className="font-sans text-xs font-bold text-white"
            >
              {product.title}
            </Text>
            <Text
              numberOfLines={1}
              className="mt-0.5 font-golos text-[11px] text-muted"
            >
              {product.artist.name}
            </Text>

            <View className="mt-2 flex-row items-end justify-between gap-2">
              <View className="min-w-0 flex-1">
                {hasPromo ? (
                  <Text
                    numberOfLines={1}
                    className="font-golos text-[10px] text-muted line-through"
                  >
                    {formatCurrency(product.compareAtPrice!)}
                  </Text>
                ) : null}
                <Text
                  numberOfLines={1}
                  className={`font-golos-semibold text-xs ${
                    product.inStock ? "text-white" : "text-muted"
                  }`}
                >
                  {formatCurrency(product.price)}
                </Text>
              </View>
              <View className="h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15">
                <Ionicons name="arrow-forward" size={12} color="#E14842" />
              </View>
            </View>
          </View>
        </View>
      </Animated.View>
    </Pressable>
  );
}

export function ChatProductShelf({
  products,
}: {
  products: ChatRecommendedProduct[];
}) {
  if (products.length === 0) return null;

  return (
    <View className="mt-3 w-full">
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={Platform.OS === "web"}
        contentContainerStyle={{ gap: 10, paddingRight: 16 }}
      >
        {products.map((product) => (
          <ChatProductCard key={product.id} product={product} />
        ))}
      </ScrollView>
    </View>
  );
}
