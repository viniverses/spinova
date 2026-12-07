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
  ChatToolDefinition,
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

export const CHAT_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.QUERY_CATALOG,
      description:
        "Consulta o catálogo ao vivo da Spinova (vinis, CDs e cassetes). Use para produtos, artistas, álbuns, gêneros, preços, lançamentos, promoções, edições ou estoque. Para consultas gerais da loja, omita 'query' e use 'sortBy' e filtros.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: {
            type: "string",
            description: "Artista, álbum ou estilo musical (omita em consultas gerais da loja).",
          },
          sortBy: {
            type: "string",
            enum: ["relevance", "price_asc", "price_desc", "release_desc"],
            description: "Ordenação: price_asc, price_desc, release_desc ou relevance.",
          },
          format: {
            type: "string",
            enum: ["vinyl", "cd", "cassette"],
          },
          edition: {
            type: "string",
            enum: ["standard", "deluxe", "colored"],
          },
          isImported: { type: "boolean" },
          onSale: { type: "boolean" },
          inStockOnly: { type: "boolean" },
          minPrice: { type: "number", description: "Preço mínimo em BRL." },
          maxPrice: { type: "number", description: "Preço máximo em BRL." },
          limit: { type: "integer", description: "Quantidade máxima (1 a 6, padrão 4)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
      description:
        "Recomenda discos em estoque com base no histórico de compras, wishlist e carrinho do cliente, excluindo itens já adquiridos ou salvos.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          genreOrMood: {
            type: "string",
            description: "Gênero, artista de referência ou clima musical opcional.",
          },
          limit: { type: "integer", description: "Quantidade (1 a 6, padrão 4)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
      description:
        "Consulta políticas oficiais e guia do vinil da Spinova: frete, SEDEX/PAC, prazo, embalagem Mailing Armor, trocas, devoluções, garantia, pagamento/PIX, pré-venda, LGPD e cuidados/180g.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: { type: "string", description: "Tema ou pergunta em português." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.GET_MY_ORDERS,
      description: "Consulta pedidos recentes, status, datas, totais e itens do cliente autenticado.",
      parameters: { type: "object", additionalProperties: false, properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.GET_MY_WISHLIST,
      description: "Consulta discos na lista de desejos do cliente autenticado com preços e estoque atuais.",
      parameters: { type: "object", additionalProperties: false, properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.GET_MY_CART,
      description: "Consulta itens atuais no carrinho do cliente autenticado com quantidades e subtotal.",
      parameters: { type: "object", additionalProperties: false, properties: {} },
    },
  },
];

const VALID_SORT_BY = new Set(["relevance", "price_asc", "price_desc", "release_desc"]);
const VALID_FORMATS = new Set(["vinyl", "cd", "cassette"]);
const VALID_EDITIONS = new Set(["standard", "deluxe", "colored"]);

const clampLimit = (value: unknown, fallback: number, max: number): number => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(max, Math.round(n))) : fallback;
};

const nonEmptyString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const positiveNumber = (value: unknown): number | undefined => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export const parseQueryCatalogArgs = (raw: Record<string, unknown>) => {
  const filter: CatalogStructuredFilter = {};
  if (typeof raw.sortBy === "string" && VALID_SORT_BY.has(raw.sortBy)) {
    filter.sortBy = raw.sortBy as CatalogStructuredFilter["sortBy"];
  }
  if (typeof raw.format === "string" && VALID_FORMATS.has(raw.format)) {
    filter.format = raw.format as ChatRecommendedProduct["format"];
  }
  if (typeof raw.edition === "string" && VALID_EDITIONS.has(raw.edition)) {
    filter.edition = raw.edition as ChatRecommendedProduct["edition"];
  }
  if (typeof raw.isImported === "boolean") filter.isImported = raw.isImported;
  if (typeof raw.onSale === "boolean") filter.onSale = raw.onSale;
  if (typeof raw.inStockOnly === "boolean") filter.inStockOnly = raw.inStockOnly;

  const minPrice = positiveNumber(raw.minPrice);
  const maxPrice = positiveNumber(raw.maxPrice);
  if (minPrice !== undefined) filter.minPrice = minPrice;
  if (maxPrice !== undefined) filter.maxPrice = maxPrice;

  return {
    query: nonEmptyString(raw.query),
    filter,
    limit: clampLimit(raw.limit, 4, 6),
  };
};

export const parseRecommendationsArgs = (raw: Record<string, unknown>) => ({
  genreOrMood: nonEmptyString(raw.genreOrMood),
  limit: clampLimit(raw.limit, 4, 6),
});

export const parseSearchHelpArgs = (
  raw: Record<string, unknown>,
  fallbackQuery: string,
) => ({
  query: nonEmptyString(raw.query) ?? fallbackQuery.trim(),
});

const TOOL_ACTIVITY_LABELS: Record<string, { active: string; complete: string }> = {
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
  TOOL_ACTIVITY_LABELS[toolName] ?? {
    active: "Consultando base Spinova...",
    complete: "Consulta concluída",
  };

const serializeProduct = (product: ChatRecommendedProduct) => {
  const hasPromo =
    product.compareAtPrice !== null &&
    Number(product.compareAtPrice) > Number(product.price);

  return {
    title: product.title,
    artist: product.artist.name,
    priceBrl: formatPriceBrl(product.price),
    ...(hasPromo
      ? { compareAtPriceBrl: formatPriceBrl(product.compareAtPrice!), onSale: true }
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
}): string =>
  JSON.stringify({
    totalReturned: input.products.length,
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
        ...(Number.isNaN(date.getTime()) ? {} : { date: orderDateFmt.format(date) }),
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
