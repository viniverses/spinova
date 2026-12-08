import {
  EDITION_PT,
  FORMAT_PT,
  ORDER_STATUS_PT,
  formatPriceBrl,
} from "./catalog-labels.ts";
import type {
  CatalogStructuredFilter,
  ChatCartItemSummary,
  ChatOrderSummary,
  ChatRecommendedProduct,
  ChatUserContext,
  RetrievedKnowledgeChunk,
} from "./chat.types.ts";

export const CHAT_TOOL_NAMES = {
  QUERY_CATALOG: "query_catalog",
  GET_PERSONALIZED_RECOMMENDATIONS: "get_personalized_recommendations",
  SEARCH_STORE_HELP: "search_store_help",
  GET_MY_ORDERS: "get_my_orders",
  GET_MY_WISHLIST: "get_my_wishlist",
  GET_MY_CART: "get_my_cart",
} as const;

export type ChatToolName =
  (typeof CHAT_TOOL_NAMES)[keyof typeof CHAT_TOOL_NAMES];

export type ToolValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: string[] };

export interface ParsedToolArgsMap {
  [CHAT_TOOL_NAMES.QUERY_CATALOG]: {
    query?: string;
    filter: CatalogStructuredFilter;
    limit: number;
  };
  [CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS]: {
    genreOrMood?: string;
    limit: number;
  };
  [CHAT_TOOL_NAMES.SEARCH_STORE_HELP]: {
    query: string;
  };
}

export const DEFAULT_CATALOG_TOOL_LIMIT = 4;
export const MAX_CATALOG_TOOL_LIMIT = 6;

const TOOL_ACTIVITY_LABELS: Record<
  ChatToolName,
  { active: string; complete: string }
> = {
  [CHAT_TOOL_NAMES.QUERY_CATALOG]: {
    active: "Consultando catálogo Spinova...",
    complete: "Catálogo Spinova consultado",
  },
  [CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS]: {
    active: "Analisando seu perfil musical...",
    complete: "Recomendações preparadas",
  },
  [CHAT_TOOL_NAMES.SEARCH_STORE_HELP]: {
    active: "Consultando base de ajuda Spinova...",
    complete: "Políticas e guia consultados",
  },
  [CHAT_TOOL_NAMES.GET_MY_ORDERS]: {
    active: "Verificando seus pedidos...",
    complete: "Pedidos recentes verificados",
  },
  [CHAT_TOOL_NAMES.GET_MY_WISHLIST]: {
    active: "Consultando sua lista de desejos...",
    complete: "Lista de desejos consultada",
  },
  [CHAT_TOOL_NAMES.GET_MY_CART]: {
    active: "Consultando seu carrinho...",
    complete: "Carrinho consultado",
  },
};

export const getToolActivityLabel = (
  toolName: string,
): { active: string; complete: string } =>
  TOOL_ACTIVITY_LABELS[toolName as ChatToolName] ?? {
    active: "Consultando base Spinova...",
    complete: "Consulta concluída",
  };

export const formatValidationErrorToolResult = (
  toolName: string,
  issues: string[],
): string =>
  JSON.stringify({
    error: `Parâmetros inválidos para '${toolName}'.`,
    issues,
  });

const serializeProduct = (product: ChatRecommendedProduct) => {
  const hasPromo =
    product.compareAtPrice !== null &&
    Number(product.compareAtPrice) > Number(product.price);

  return {
    title: product.title,
    artist: product.artist.name,
    priceBrl: formatPriceBrl(product.price),
    ...(hasPromo
      ? {
          compareAtPriceBrl: formatPriceBrl(product.compareAtPrice!),
          onSale: true,
        }
      : {}),
    format: FORMAT_PT[product.format],
    edition: EDITION_PT[product.edition],
    origin: product.isImported ? "Importado" : "Nacional",
    inStock: product.inStock,
    stockQuantity: product.stockQuantity,
    ...(product.releaseDate ? { releaseDate: product.releaseDate } : {}),
    ...(product.genre ? { genre: product.genre } : {}),
  };
};

export const formatCatalogToolResult = (input: {
  products: ChatRecommendedProduct[];
  query?: string;
  usedVectorFallback?: boolean;
}): string =>
  JSON.stringify({
    totalReturned: input.products.length,
    ...(input.query ? { query: input.query } : {}),
    ...(input.usedVectorFallback
      ? {
          matchedBySemanticSimilarity: true,
          note: "Sem correspondência exata; resultados são aproximações semânticas.",
        }
      : {}),
    products: input.products.map(serializeProduct),
  });

export const formatRecommendationsToolResult = (input: {
  products: ChatRecommendedProduct[];
  userContext: ChatUserContext | null;
  requestedGenreOrMood?: string;
  matchedGenreOrMood?: boolean;
}): string =>
  JSON.stringify({
    totalReturned: input.products.length,
    ...(input.requestedGenreOrMood && input.matchedGenreOrMood === false
      ? {
          requestedGenreOrMood: input.requestedGenreOrMood,
          matchedGenreOrMood: false,
          note: `Sem correspondência direta para "${input.requestedGenreOrMood}"; sugestões abaixo são destaques gerais em estoque.`,
        }
      : {}),
    ...(input.userContext
      ? {
          userProfile: {
            purchasedArtists: input.userContext.purchasedArtists.slice(0, 8),
            preferredGenres: input.userContext.preferredGenres.slice(0, 6),
          },
        }
      : {}),
    products: input.products.map(serializeProduct),
  });

export const formatHelpToolResult = (chunks: RetrievedKnowledgeChunk[]): string =>
  JSON.stringify({
    totalReturned: chunks.length,
    chunks: chunks.map((c) => ({
      title: c.title,
      domain: c.metadata.domain ?? "Base Spinova",
      content: c.content,
    })),
  });

const orderDateFmt = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

export const formatOrdersToolResult = (orders: ChatOrderSummary[]): string =>
  JSON.stringify({
    totalOrders: orders.length,
    orders: orders.map((order) => {
      const date = new Date(order.createdAt);
      return {
        code: `#${order.id.slice(0, 8).toUpperCase()}`,
        status: ORDER_STATUS_PT[order.status],
        ...(Number.isNaN(date.getTime())
          ? {}
          : { date: orderDateFmt.format(date) }),
        totalBrl: formatPriceBrl(order.total),
        items: order.items.map((item) => ({
          title: item.title,
          artist: item.artistName,
          quantity: item.quantity,
        })),
      };
    }),
  });

export const formatWishlistToolResult = (input: {
  wishlist: ChatUserContext["wishlist"];
  hydratedProducts: ChatRecommendedProduct[];
}): string => {
  const byId = new Map(input.hydratedProducts.map((p) => [p.id, p]));
  return JSON.stringify({
    totalItems: input.wishlist.length,
    items: input.wishlist.map((item) => {
      const live = byId.get(item.productId);
      return live
        ? serializeProduct(live)
        : { title: item.title, artist: item.artistName };
    }),
  });
};

export const formatCartToolResult = (input: {
  cart: ChatCartItemSummary[];
  hydratedProducts: ChatRecommendedProduct[];
}): string => {
  const byId = new Map(input.hydratedProducts.map((p) => [p.id, p]));
  const subtotal = input.cart.reduce(
    (sum, item) => sum + Number(item.price) * item.quantity,
    0,
  );

  return JSON.stringify({
    totalItems: input.cart.reduce((sum, item) => sum + item.quantity, 0),
    subtotalBrl: formatPriceBrl(subtotal.toFixed(2)),
    items: input.cart.map((item) => {
      const live = byId.get(item.productId);
      return {
        title: item.title,
        artist: item.artistName,
        quantity: item.quantity,
        unitPriceBrl: formatPriceBrl(item.price),
        ...(live
          ? {
              inStock: live.inStock,
              stockQuantity: live.stockQuantity,
              format: FORMAT_PT[live.format],
              edition: EDITION_PT[live.edition],
            }
          : {}),
      };
    }),
  });
};
