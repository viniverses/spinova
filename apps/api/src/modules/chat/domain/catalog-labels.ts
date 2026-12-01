import type {
  ChatRecommendedProduct,
  ChatUserContext,
} from "./chat.types.ts";

export const ORDER_STATUS_PT: Record<
  ChatUserContext["recentOrders"][number]["status"],
  string
> = {
  pending: "Aguardando pagamento",
  paid: "Pagamento confirmado",
  processing: "Em separação na expedição",
  shipped: "Enviado para entrega",
  delivered: "Entregue",
  cancelled: "Cancelado",
  refunded: "Estornado",
};

export const FORMAT_PT: Record<ChatRecommendedProduct["format"], string> = {
  vinyl: "Vinil",
  cd: "CD",
  cassette: "Cassete",
};

export const EDITION_PT: Record<ChatRecommendedProduct["edition"], string> = {
  standard: "Standard",
  deluxe: "Deluxe",
  colored: "Colorido",
};

export const formatPriceBrl = (price: string): string =>
  `R$ ${price.replace(".", ",")}`;
