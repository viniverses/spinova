import {
  isPersonalizedRecommendationText,
  type ChatIntent,
} from "./chat-intent.ts";
import { normalizeChatText } from "./chat-text.ts";
import type {
  CatalogStructuredFilter,
  ChatHistoryMessage,
  LlmMessage,
} from "./chat.types.ts";

export const ROUTER_INTENT_VALUES = [
  "orders",
  "wishlist",
  "cart",
  "policy",
  "recommend",
  "catalog_search",
  "small_talk",
] as const;

export type RouterIntentLabel = (typeof ROUTER_INTENT_VALUES)[number];

export interface RouterDecision {
  intents: RouterIntentLabel[];
  standaloneQuery: string;
  filter: CatalogStructuredFilter | null;
}

const ROUTER_INTENT_SET = new Set<string>(ROUTER_INTENT_VALUES);
const SORT_BY_SET = new Set<string>(["price_asc", "price_desc", "release_desc"]);
const EDITION_SET = new Set<string>(["colored", "deluxe"]);
const FORMAT_SET = new Set<string>(["cd", "cassette"]);

export const ROUTER_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["intents", "standaloneQuery", "filter"],
  properties: {
    intents: {
      type: "array",
      items: {
        type: "string",
        enum: [...ROUTER_INTENT_VALUES],
      },
      minItems: 1,
    },
    standaloneQuery: {
      type: "string",
    },
    filter: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            onSale: { type: "boolean" },
            sortBy: {
              type: "string",
              enum: ["price_asc", "price_desc", "release_desc"],
            },
            maxPrice: { type: "number" },
            minPrice: { type: "number" },
            edition: { type: "string", enum: ["colored", "deluxe"] },
            format: { type: "string", enum: ["cd", "cassette"] },
            isImported: { type: "boolean" },
            inStockOnly: { type: "boolean" },
          },
        },
      ],
    },
  },
};

const MAX_ROUTER_HISTORY_MESSAGES = 4;
const MAX_ROUTER_HISTORY_CHARS = 300;

const ROUTER_SYSTEM_PROMPT = [
  "Você é um roteador de intenções para a Spinova (loja brasileira de discos de vinil).",
  "Analise o histórico recente e a mensagem atual do cliente e devolva APENAS JSON válido seguindo o schema.",
  "",
  "Intenções disponíveis (pode combinar várias na mesma mensagem):",
  '- "orders": consultar pedidos, compras anteriores, status ou rastreio DO CLIENTE (ex.: "onde está meu rastreio", "minha encomenda").',
  '- "wishlist": consultar a lista de desejos / favoritos do cliente.',
  '- "cart": consultar itens no carrinho atual do cliente.',
  '- "policy": políticas da loja, frete, troca, devolução, PIX, boleto, parcelamento, embalagem, pré-venda, LGPD, cuidados com vinil, como rastrear ou encomendas sob demanda.',
  '- "recommend": pedir sugestões/recomendações/curadoria de discos.',
  '- "catalog_search": buscar disco, artista, gênero, preço, edição ou disponibilidade no catálogo.',
  '- "small_talk": apenas cumprimento/agradecimento/despedida sem pergunta real.',
  "",
  "Regras para standaloneQuery:",
  "- Reescreva a pergunta do cliente como uma busca autossuficiente em português, resolvendo pronomes e elipses pelo histórico (ex.: após falar de Pink Floyd, 'e tem colorido?' vira 'discos de Pink Floyd em edição colorida').",
  "- Se a mensagem já for completa, mantenha concisa e limpa.",
  "",
  "Regras para filter:",
  "- Use null quando não houver filtro estruturado de catálogo.",
  "- Preencha apenas os campos explicitamente pedidos (onSale, sortBy, maxPrice, minPrice, edition, format, isImported, inStockOnly).",
  "- Não use onSale=true para perguntas sobre 'desconto no PIX' ou políticas de pagamento, a menos que o cliente também peça discos em promoção.",
].join("\n");

export const buildRouterMessages = (
  message: string,
  history: ChatHistoryMessage[],
): LlmMessage[] => {
  const recentHistory = history
    .filter((entry) => entry.content.trim().length > 0)
    .slice(-MAX_ROUTER_HISTORY_MESSAGES)
    .map((entry) => ({
      role: entry.role,
      content: entry.content.trim().slice(0, MAX_ROUTER_HISTORY_CHARS),
    }));

  return [
    { role: "system", content: ROUTER_SYSTEM_PROMPT },
    ...recentHistory,
    { role: "user", content: message.trim() },
  ];
};

const parseFilter = (raw: unknown): CatalogStructuredFilter | null => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return null;

  const obj = raw as Record<string, unknown>;
  const filter: CatalogStructuredFilter = {};
  let hasField = false;

  if (typeof obj.onSale === "boolean") {
    filter.onSale = obj.onSale;
    hasField = true;
  }
  if (typeof obj.sortBy === "string" && SORT_BY_SET.has(obj.sortBy)) {
    filter.sortBy = obj.sortBy as CatalogStructuredFilter["sortBy"];
    hasField = true;
  }
  if (
    typeof obj.maxPrice === "number" &&
    Number.isFinite(obj.maxPrice) &&
    obj.maxPrice > 0
  ) {
    filter.maxPrice = obj.maxPrice;
    hasField = true;
  }
  if (
    typeof obj.minPrice === "number" &&
    Number.isFinite(obj.minPrice) &&
    obj.minPrice > 0
  ) {
    filter.minPrice = obj.minPrice;
    hasField = true;
  }
  if (typeof obj.edition === "string" && EDITION_SET.has(obj.edition)) {
    filter.edition = obj.edition as "colored" | "deluxe";
    hasField = true;
  }
  if (typeof obj.format === "string" && FORMAT_SET.has(obj.format)) {
    filter.format = obj.format as "cd" | "cassette";
    hasField = true;
  }
  if (typeof obj.isImported === "boolean") {
    filter.isImported = obj.isImported;
    hasField = true;
  }
  if (typeof obj.inStockOnly === "boolean") {
    filter.inStockOnly = obj.inStockOnly;
    hasField = true;
  }

  return hasField ? filter : null;
};

export const parseRouterDecision = (raw: unknown): RouterDecision | null => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.intents) || typeof obj.standaloneQuery !== "string") {
    return null;
  }

  const intents = [
    ...new Set(
      obj.intents.filter(
        (item): item is RouterIntentLabel =>
          typeof item === "string" && ROUTER_INTENT_SET.has(item),
      ),
    ),
  ];

  if (intents.length === 0) return null;

  const filter = parseFilter(obj.filter);

  return {
    intents,
    standaloneQuery: obj.standaloneQuery.trim(),
    filter,
  };
};

export const mapRouterDecisionToIntent = (
  decision: RouterDecision,
  originalMessage: string,
): ChatIntent => {
  const trimmedMessage = originalMessage.trim();
  const normalizedMessage = normalizeChatText(trimmedMessage);
  const intentSet = new Set(decision.intents);

  const isSmallTalk = intentSet.has("small_talk") && intentSet.size === 1;
  const wantsOrders = intentSet.has("orders");
  const wantsWishlist = intentSet.has("wishlist");
  const wantsCart = intentSet.has("cart");
  const wantsPolicy = intentSet.has("policy");
  const wantsRecommendations = intentSet.has("recommend");
  const wantsCatalogSearch =
    intentSet.has("catalog_search") || decision.filter !== null;
  const isPersonalizedRec =
    wantsRecommendations && isPersonalizedRecommendationText(normalizedMessage);

  const needsUserContext =
    wantsOrders || wantsWishlist || wantsCart || wantsRecommendations;
  const isOrderOnly =
    wantsOrders &&
    !wantsRecommendations &&
    !wantsWishlist &&
    !wantsCart &&
    !wantsCatalogSearch &&
    !wantsPolicy;
  const isWishlistOnly =
    wantsWishlist &&
    !wantsRecommendations &&
    !wantsOrders &&
    !wantsCart &&
    !wantsCatalogSearch &&
    !wantsPolicy;
  const isCartOnly =
    wantsCart &&
    !wantsRecommendations &&
    !wantsOrders &&
    !wantsWishlist &&
    !wantsCatalogSearch &&
    !wantsPolicy;
  const skipCatalogSearch =
    isSmallTalk || (!wantsCatalogSearch && !wantsRecommendations);
  const skipHelp = isSmallTalk || !wantsPolicy;

  return {
    trimmedMessage,
    normalizedMessage,
    isSmallTalk,
    wantsOrders,
    wantsWishlist,
    wantsCart,
    wantsPolicy,
    isPersonalizedRec,
    wantsRecommendations,
    needsUserContext,
    isOrderOnly,
    isWishlistOnly,
    isCartOnly,
    skipCatalogSearch,
    skipHelp,
    catalogFilter: decision.filter,
    effectiveQuery: decision.standaloneQuery || trimmedMessage,
  };
};
