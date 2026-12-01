import type { ChatHistoryMessage } from "./chat.types.ts";

const FOLLOW_UP_MAX_LENGTH = 60;
const SMALL_TALK_MAX_LENGTH = 50;

const ORDER_QUERY_RE =
  /\b(meu pedido|meus pedidos|ultimo pedido|status do pedido|historico de pedidos|historico de compras|minha compra|minhas compras|ja comprei|minha encomenda|minhas encomendas|rastreio|rastreamento)\b/;
const WISHLIST_QUERY_RE =
  /\b(lista de desejos|wishlist|favoritos|meus desejos|salvos)\b/;
const RECOMMEND_QUERY_RE =
  /\b(recomend\w*|sugest\w*|suger\w*|sugir\w*|indic\w*|parecid\w*|similar\w*|curadoria|descobrir)\b/;
const TIPS_QUERY_RE = /\bdicas?\b/;
const PERSONALIZED_REC_RE =
  /\b(meu historico|minhas compras|minha colecao|meu perfil|meu gosto|minha lista|minha wishlist|para mim|pra mim|baseado no meu|com base no meu)\b/;
const POLICY_QUERY_RE =
  /\b(troc\w*|devolu\w*|estorn\w*|arrependimento|defeit\w*|empenad\w*|amassad\w*|lacre|pix|boleto|parcel\w*|cartao|pagamento\w*|frete|sedex|pac|entreg\w*|prazo|postagem|embalagem|fora da capa|pre.?venda\w*|garantia|lgpd|segur\w*|privacidade|ssl|criptograf\w*|autentic\w*|cuidar|armazenar|180g|gramatura|heavyweight|picture disc|remaster\w*|suporte|atendimento|encomend\w*|rastreio|rastreamento)\b/;
const SMALL_TALK_SEGMENT_RE =
  /^(oi|ola|opa|e ai|eai|bom dia|boa tarde|boa noite|tudo bem|td bem|tudo certo|muito obrigad[oa]|obrigad[oa]|valeu|vlw|brigado|tchau|ate mais|ate logo|ok|blz|beleza)$/;
const FOLLOW_UP_RE =
  /^(e |mas |ou |e se |tambem |mais |outro |outra |outros |outras |tem outro|tem mais|tem colorido|tem nacional|tem importado|esse |essa |esses |essas |dele |dela |disso |sobre isso|qual o prazo|qual o preco|quanto custa|quanto ta|tem em estoque|pode parcelar)/;

export interface ChatIntent {
  trimmedMessage: string;
  normalizedMessage: string;
  isSmallTalk: boolean;
  wantsOrders: boolean;
  wantsWishlist: boolean;
  wantsPolicy: boolean;
  isPersonalizedRec: boolean;
  wantsRecommendations: boolean;
  needsUserContext: boolean;
  isOrderOnly: boolean;
  isWishlistOnly: boolean;
  skipCatalogSearch: boolean;
  skipHelp: boolean;
  effectiveQuery: string;
}

export const normalizeChatText = (text: string): string =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

export const isSmallTalkMessage = (normalizedMessage: string): boolean => {
  if (
    normalizedMessage.length === 0 ||
    normalizedMessage.length > SMALL_TALK_MAX_LENGTH
  ) {
    return false;
  }

  const segments = normalizedMessage
    .split(/[,!?.]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  return (
    segments.length > 0 &&
    segments.every((segment) => SMALL_TALK_SEGMENT_RE.test(segment))
  );
};

export const resolveFollowUpQuery = (
  message: string,
  normalizedMessage: string,
  history: ChatHistoryMessage[],
): string => {
  if (
    message.length < FOLLOW_UP_MAX_LENGTH &&
    FOLLOW_UP_RE.test(normalizedMessage)
  ) {
    const previousUserMsg = [...history]
      .reverse()
      .find((entry) => entry.role === "user" && entry.content.trim().length > 0);
    if (previousUserMsg) {
      return `${previousUserMsg.content.trim()}\n${message}`;
    }
  }

  return message;
};

export const classifyChatIntent = (
  message: string,
  history: ChatHistoryMessage[],
): ChatIntent => {
  const trimmedMessage = message.trim();
  const normalizedMessage = normalizeChatText(trimmedMessage);
  const isSmallTalk = isSmallTalkMessage(normalizedMessage);

  const wantsOrders = ORDER_QUERY_RE.test(normalizedMessage);
  const wantsWishlist = WISHLIST_QUERY_RE.test(normalizedMessage);
  const wantsPolicy = POLICY_QUERY_RE.test(normalizedMessage);
  const isPersonalizedRec = PERSONALIZED_REC_RE.test(normalizedMessage);
  const wantsRecommendations =
    RECOMMEND_QUERY_RE.test(normalizedMessage) ||
    (TIPS_QUERY_RE.test(normalizedMessage) && !wantsPolicy) ||
    (isPersonalizedRec && !wantsOrders && !wantsWishlist && !wantsPolicy);
  const needsUserContext =
    wantsOrders || wantsWishlist || wantsRecommendations;
  const isOrderOnly = wantsOrders && !wantsRecommendations && !wantsWishlist;
  const isWishlistOnly = wantsWishlist && !wantsRecommendations;
  const skipCatalogSearch = isOrderOnly || isWishlistOnly;
  const skipHelp =
    (wantsRecommendations || isOrderOnly || isWishlistOnly) && !wantsPolicy;
  const effectiveQuery = resolveFollowUpQuery(
    trimmedMessage,
    normalizedMessage,
    history,
  );

  return {
    trimmedMessage,
    normalizedMessage,
    isSmallTalk,
    wantsOrders,
    wantsWishlist,
    wantsPolicy,
    isPersonalizedRec,
    wantsRecommendations,
    needsUserContext,
    isOrderOnly,
    isWishlistOnly,
    skipCatalogSearch,
    skipHelp,
    effectiveQuery,
  };
};
