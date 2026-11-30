import { Ionicons } from "@expo/vector-icons";
import { type Href, useRouter } from "expo-router";
import { Pressable, Text, View } from "react-native";

export function HelpContactCard() {
  const router = useRouter();

  const handleContactPress = () => {
    router.push("/chat" as Href);
  };

  return (
    <View className="mt-8 rounded-2xl bg-[#1C1A1F] p-5 border border-white/10 items-center text-center">
      <View className="h-12 w-12 items-center justify-center rounded-full bg-primary/20 mb-3">
        <Ionicons name="chatbubbles-outline" size={24} color="#FFFFFF" />
      </View>
      <Text className="font-sans text-lg font-bold text-white text-center">
        Ainda ficou com alguma dúvida?
      </Text>
      <Text className="mt-1 font-golos text-xs text-white/60 text-center leading-4 px-3">
        Converse com o Curador Spinova para tirar dúvidas ou receber sugestões
        para a sua coleção.
      </Text>

      <Pressable
        onPress={handleContactPress}
        accessibilityRole="button"
        accessibilityLabel="Abrir chat com o Curador Spinova"
        className="mt-4 w-full items-center justify-center rounded-xl bg-primary py-3.5 px-4 active:opacity-90"
      >
        <View className="flex-row items-center gap-2">
          <Text className="font-sans text-sm font-bold text-white">
            Converse com a gente!
          </Text>
          <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
        </View>
      </Pressable>
    </View>
  );
}
