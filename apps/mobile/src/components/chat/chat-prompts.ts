import type { Ionicons } from "@expo/vector-icons";

export type ChatQuickPrompt = {
  id: string;
  label: string;
  description: string;
  prompt: string;
  icon: keyof typeof Ionicons.glyphMap;
  accent?: boolean;
};

export const CHAT_QUICK_PROMPTS: ChatQuickPrompt[] = [
  {
    id: "history",
    label: "Sugestões para minha coleção",
    description: "Discos em estoque a partir do seu histórico",
    prompt: "Recomende discos de vinil com base no meu histórico de compras",
    icon: "disc-outline",
    accent: true,
  },
  {
    id: "cheapest",
    label: "Mais baratos da loja",
    description: "Vinis com menor preço disponíveis no catálogo",
    prompt: "Quais são os discos de vinil mais baratos da loja?",
    icon: "pricetag-outline",
  },
  {
    id: "releases",
    label: "Novos lançamentos",
    description: "Álbuns recém-lançados e edições recentes",
    prompt: "Quais são os novos lançamentos de vinil disponíveis na loja?",
    icon: "sparkles-outline",
  },
  {
    id: "preorder",
    label: "Como funciona a pré-venda?",
    description: "Reserva, datas de lançamento e envio combinado",
    prompt: "Como funcionam as pré-vendas e o envio dos discos?",
    icon: "time-outline",
  },
  {
    id: "delivery",
    label: "Prazo de entrega e embalagem",
    description: "SEDEX, PAC, postagem e caixa Mailing Armor",
    prompt: "Qual o prazo de entrega e como os discos são embalados?",
    icon: "cube-outline",
  },
  {
    id: "returns",
    label: "Trocas e cuidados com vinil",
    description: "Disco empenado, garantia e vinil 180g",
    prompt: "Como funciona a troca se um vinil lacrado vier com defeito?",
    icon: "shield-checkmark-outline",
  },
];

export const CHAT_PROMPT_BY_ID: Record<string, string> = Object.fromEntries(
  CHAT_QUICK_PROMPTS.map((item) => [item.id, item.prompt]),
);
