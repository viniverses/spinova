import { extractAssistantEntities } from "./assistant-entities.ts";
import { normalizeChatText } from "./chat-text.ts";
import type {
  CatalogStructuredFilter,
  ChatHistoryMessage,
} from "./chat.types.ts";

export { normalizeChatText } from "./chat-text.ts";

const FOLLOW_UP_MAX_LENGTH = 60;
const SMALL_TALK_MAX_LENGTH = 50;

const ORDER_QUERY_RE =
  /\b(meu pedido|meus pedidos|ultimo pedido|status do pedido|historico de pedidos|historico de compras|minha compra|minhas compras|ja comprei|minha encomenda|minhas encomendas|meu rastreio|meu rastreamento|codigo de rastreio do meu|onde esta\s+(?:o\s+)?(?:meu\s+)?(?:rastreio|pedido|encomenda))\b/;
const WISHLIST_QUERY_RE =
  /\b(lista de desejos|wishlist|favoritos|meus desejos|salvos)\b/;
const CART_QUERY_RE =
  /\b(meu carrinho|no carrinho|itens do carrinho|tem no carrinho|no meu carrinho|meu cesto)\b/;
const RECOMMEND_QUERY_RE =
  /\b(recomend\w*|sugest\w*|suger\w*|sugir\w*|indic\w*|parecid\w*|similar\w*|curadoria|descobrir)\b/;
const TIPS_QUERY_RE = /\bdicas?\b/;
const PERSONALIZED_REC_RE =
  /\b(meu historico|minhas compras|minha colecao|meu perfil|meu gosto|minha lista|minha wishlist|para mim|pra mim|baseado no meu|com base no meu)\b/;
const POLICY_QUERY_RE =
  /\b(troc\w*|devolu\w*|estorn\w*|arrependimento|defeit\w*|empenad\w*|amassad\w*|lacre|pix|boleto|parcel\w*|cartao|pagamento\w*|frete|sedex|pac|entreg\w*|prazo|postagem|embalagem|fora da capa|pre.?venda\w*|garantia|lgpd|segur\w*|privacidade|ssl|criptograf\w*|autentic\w*|cuidar|armazenar|180g|gramatura|heavyweight|picture disc|remaster\w*|suporte|atendimento|como rastre\w*|rastreamento de pedidos|fazem encomenda|encomendar\b)\b/;
const EXPLICIT_PROMO_RE = /\b(promoc\w*|oferta\w*|liquidac\w*)\b/;
const DISCOUNT_WORD_RE = /\b(desconto\w*)\b/;
const PAYMENT_DISCOUNT_RE = /\b(pix|cupom|cupons|boleto|cartao|pagamento)\b/;
const EDITION_COLORED_RE = /\b(colorid[oa]s?|colored|splatter|marmorizad[oa]s?)\b/;
const EDITION_DELUXE_RE = /\b(deluxe|edicao especial|edicoes especiais)\b/;
const FORMAT_CD_RE = /\b(cds?)\b/;
const FORMAT_CASSETTE_RE = /\b(cassetes?|fitas?\s*k7|k7)\b/;
const ORIGIN_IMPORTED_RE = /\b(importad[oa]s?)\b/;
const ORIGIN_NATIONAL_RE = /\b(naciona(?:l|is))\b/;
const SORT_PRICE_ASC_RE =
  /\b(mais barat[oa]s?|menor preco|menores precos|mais em conta|mais acessive(?:l|is))\b/;
const SORT_PRICE_DESC_RE = /\b(mais car[oa]s?|maior preco|maiores precos)\b/;
const SORT_RELEASE_DESC_RE =
  /\b(lancamentos?|ultimos?\s+lancamentos?|recem.?lancad[oa]s?|mais recentes?|novidades?)\b/;
const MAX_PRICE_RE =
  /\b(?:ate|menos de|abaixo de|no maximo|maximo de|por ate)\s*(?:r\$\s*)?(\d{2,4}(?:[.,]\d{1,2})?)\b/;
const MIN_PRICE_RE =
  /\b(?:acima de|mais de|a partir de)\s*(?:r\$\s*)?(\d{2,4}(?:[.,]\d{1,2})?)\b/;
const IN_STOCK_BROWSE_RE = /\b(em estoque|pronta entrega|disponive(?:l|is))\b/;
const SMALL_TALK_PHRASE_SOURCE =
  "(?:muito obrigad[oa]|obrigad[oa]|bom dia|boa tarde|boa noite|tudo bem|td bem|tudo bom|td bom|tudo certo|td certo|ate mais|ate logo|e ai|eai|oi|ola|opa|valeu|vlw|brigado|obg|tchau|ok|blz|beleza)";
const SMALL_TALK_SEGMENT_RE = new RegExp(
  `^${SMALL_TALK_PHRASE_SOURCE}(?:\\s+${SMALL_TALK_PHRASE_SOURCE})*$`,
);
const FOLLOW_UP_RE =
  /^(e |mas |ou |e se |e o |e a |e os |e as |tambem |mais |outro\b|outra\b|outros\b|outras\b|tem outro|tem mais|tem colorido|tem nacional|tem importado|tem disponivel|ta disponivel|esta disponivel|tem na loja|esse |essa |esses |essas |este |esta |estes |estas |ele |ela |eles |elas |dele |dela |nele |nela |disso |nisso |sobre isso|qual o prazo|qual o frete|qual o preco|qual e o preco|qual o valor|quanto custa|quanto fica|quanto ta|tem em estoque|pode parcelar|da pra parcelar|aceita pix)/;
const MORE_OPTIONS_FOLLOW_UP_RE =
  /^(mais |outro\b|outra\b|outros\b|outras\b|tem outro|tem mais)/;

export interface ChatIntent {
  trimmedMessage: string;
  normalizedMessage: string;
  isSmallTalk: boolean;
  wantsOrders: boolean;
  wantsWishlist: boolean;
  wantsCart: boolean;
  wantsPolicy: boolean;
  isPersonalizedRec: boolean;
  wantsRecommendations: boolean;
  needsUserContext: boolean;
  isOrderOnly: boolean;
  isWishlistOnly: boolean;
  isCartOnly: boolean;
  skipCatalogSearch: boolean;
  skipHelp: boolean;
  catalogFilter: CatalogStructuredFilter | null;
  effectiveQuery: string;
}

const parsePriceValue = (raw: string | undefined): number | undefined => {
  if (!raw) return undefined;
  const parsed = Number(raw.replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

export const extractCatalogFilter = (
  normalizedMessage: string,
  wantsPolicy: boolean,
): CatalogStructuredFilter | null => {
  const filter: CatalogStructuredFilter = {};
  let hasFilter = false;

  if (
    EXPLICIT_PROMO_RE.test(normalizedMessage) ||
    (DISCOUNT_WORD_RE.test(normalizedMessage) &&
      !PAYMENT_DISCOUNT_RE.test(normalizedMessage))
  ) {
    filter.onSale = true;
    hasFilter = true;
  }

  if (SORT_PRICE_ASC_RE.test(normalizedMessage)) {
    filter.sortBy = "price_asc";
    hasFilter = true;
  } else if (SORT_PRICE_DESC_RE.test(normalizedMessage)) {
    filter.sortBy = "price_desc";
    hasFilter = true;
  } else if (SORT_RELEASE_DESC_RE.test(normalizedMessage)) {
    filter.sortBy = "release_desc";
    hasFilter = true;
  }

  const maxPrice = parsePriceValue(normalizedMessage.match(MAX_PRICE_RE)?.[1]);
  if (maxPrice !== undefined) {
    filter.maxPrice = maxPrice;
    hasFilter = true;
  }

  const minPrice = parsePriceValue(normalizedMessage.match(MIN_PRICE_RE)?.[1]);
  if (minPrice !== undefined) {
    filter.minPrice = minPrice;
    hasFilter = true;
  }

  if (!wantsPolicy) {
    if (EDITION_COLORED_RE.test(normalizedMessage)) {
      filter.edition = "colored";
      hasFilter = true;
    } else if (EDITION_DELUXE_RE.test(normalizedMessage)) {
      filter.edition = "deluxe";
      hasFilter = true;
    }

    if (FORMAT_CD_RE.test(normalizedMessage)) {
      filter.format = "cd";
      hasFilter = true;
    } else if (FORMAT_CASSETTE_RE.test(normalizedMessage)) {
      filter.format = "cassette";
      hasFilter = true;
    }

    if (ORIGIN_IMPORTED_RE.test(normalizedMessage)) {
      filter.isImported = true;
      hasFilter = true;
    } else if (ORIGIN_NATIONAL_RE.test(normalizedMessage)) {
      filter.isImported = false;
      hasFilter = true;
    }
  }

  if (!hasFilter) return null;

  if (IN_STOCK_BROWSE_RE.test(normalizedMessage)) {
    filter.inStockOnly = true;
  }

  return filter;
};

export const isSmallTalkMessage = (normalizedMessage: string): boolean => {
  if (
    normalizedMessage.length === 0 ||
    normalizedMessage.length > SMALL_TALK_MAX_LENGTH
  ) {
    return false;
  }

  const segments = normalizedMessage
    .split(/[,!?.]+/)
    .map((segment) => segment.replace(/\s+/g, " ").trim())
    .filter((segment) => segment.length > 0);

  return (
    segments.length > 0 &&
    segments.every((segment) => SMALL_TALK_SEGMENT_RE.test(segment))
  );
};

const findLastMessageIndex = (
  history: ChatHistoryMessage[],
  role: ChatHistoryMessage["role"],
): number => {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]!.role === role && history[i]!.content.trim().length > 0) {
      return i;
    }
  }
  return -1;
};

interface IntentFlags {
  wantsOrders: boolean;
  wantsWishlist: boolean;
  wantsCart: boolean;
  wantsPolicy: boolean;
  isPersonalizedRec: boolean;
  wantsRecommendations: boolean;
}

const detectIntentFlags = (normalizedMessage: string): IntentFlags => {
  const wantsOrders = ORDER_QUERY_RE.test(normalizedMessage);
  const wantsWishlist = WISHLIST_QUERY_RE.test(normalizedMessage);
  const wantsCart = CART_QUERY_RE.test(normalizedMessage);
  const wantsPolicy = POLICY_QUERY_RE.test(normalizedMessage);
  const isPersonalizedRec = PERSONALIZED_REC_RE.test(normalizedMessage);
  const wantsRecommendations =
    RECOMMEND_QUERY_RE.test(normalizedMessage) ||
    (TIPS_QUERY_RE.test(normalizedMessage) && !wantsPolicy) ||
    (isPersonalizedRec &&
      !wantsOrders &&
      !wantsWishlist &&
      !wantsCart &&
      !wantsPolicy);

  return {
    wantsOrders,
    wantsWishlist,
    wantsCart,
    wantsPolicy,
    isPersonalizedRec,
    wantsRecommendations,
  };
};

export const isPersonalizedRecommendationText = (
  normalizedMessage: string,
): boolean => PERSONALIZED_REC_RE.test(normalizedMessage);

export const resolveFollowUpQuery = (
  message: string,
  normalizedMessage: string,
  history: ChatHistoryMessage[],
): string => {
  if (
    message.length >= FOLLOW_UP_MAX_LENGTH ||
    !FOLLOW_UP_RE.test(normalizedMessage)
  ) {
    return message;
  }

  const lastUserIndex = findLastMessageIndex(history, "user");
  const lastAssistantIndex = findLastMessageIndex(history, "assistant");
  const previousUserMsg =
    lastUserIndex >= 0 ? history[lastUserIndex]!.content.trim() : null;
  const previousAssistantMsg =
    lastAssistantIndex > lastUserIndex
      ? history[lastAssistantIndex]!.content.trim()
      : null;

  const wantsMoreOptions = MORE_OPTIONS_FOLLOW_UP_RE.test(normalizedMessage);

  if (previousAssistantMsg && !wantsMoreOptions) {
    const assistantEntities = extractAssistantEntities(previousAssistantMsg);
    if (assistantEntities.length > 0) {
      const hasFullPair = assistantEntities.some((entity) =>
        entity.includes(" — "),
      );
      const prevUserIsGenericRec =
        previousUserMsg !== null &&
        detectIntentFlags(normalizeChatText(previousUserMsg))
          .wantsRecommendations;

      if (previousUserMsg && !prevUserIsGenericRec && !hasFullPair) {
        return `${previousUserMsg}\n${assistantEntities.join("\n")}\n${message}`;
      }

      return `${assistantEntities.join("\n")}\n${message}`;
    }
  }

  return previousUserMsg ? `${previousUserMsg}\n${message}` : message;
};

export const classifyChatIntent = (
  message: string,
  history: ChatHistoryMessage[],
): ChatIntent => {
  const trimmedMessage = message.trim();
  const normalizedMessage = normalizeChatText(trimmedMessage);
  const isSmallTalk = isSmallTalkMessage(normalizedMessage);

  const {
    wantsOrders,
    wantsWishlist,
    wantsCart,
    wantsPolicy,
    isPersonalizedRec,
    wantsRecommendations,
  } = detectIntentFlags(normalizedMessage);
  const effectiveQuery = resolveFollowUpQuery(
    trimmedMessage,
    normalizedMessage,
    history,
  );
  const isSpecificFollowUp =
    effectiveQuery !== trimmedMessage &&
    !MORE_OPTIONS_FOLLOW_UP_RE.test(normalizedMessage);
  const catalogFilter =
    wantsOrders || wantsWishlist || wantsCart || isSpecificFollowUp
      ? null
      : extractCatalogFilter(normalizedMessage, wantsPolicy);
  const needsUserContext =
    wantsOrders || wantsWishlist || wantsCart || wantsRecommendations;
  const isOrderOnly =
    wantsOrders && !wantsRecommendations && !wantsWishlist && !wantsCart;
  const isWishlistOnly =
    wantsWishlist && !wantsRecommendations && !wantsOrders && !wantsCart;
  const isCartOnly =
    wantsCart && !wantsRecommendations && !wantsOrders && !wantsWishlist;
  const skipCatalogSearch = isOrderOnly || isWishlistOnly || isCartOnly;
  const skipHelp =
    (wantsRecommendations ||
      isOrderOnly ||
      isWishlistOnly ||
      isCartOnly ||
      catalogFilter !== null) &&
    !wantsPolicy;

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
    catalogFilter,
    effectiveQuery,
  };
};
