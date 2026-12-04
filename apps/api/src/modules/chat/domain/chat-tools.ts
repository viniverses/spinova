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
        "Busca, filtra e ordena discos do catálogo ao vivo da loja Spinova. Use para encontrar artistas, álbuns, gêneros, preços (mais barato, mais caro, faixa de preço), lançamentos, promoções, edições (colorido, deluxe), formato (vinil, cd, cassete), importados/nacionais ou disponibilidade em estoque. Para perguntas sobre o catálogo inteiro sem artista/álbum/gênero específico (ex.: 'qual o vinil mais barato da loja?', 'qual o mais caro?', 'quais os lançamentos?'), DEIXE o campo query vazio/omitido e use apenas sortBy e os filtros.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: {
            type: "string",
            description:
              "Nome de artista, álbum, gênero ou estilo musical (ex.: 'FKA twigs', 'Blonde', 'rock psicodélico'). OMITA este campo quando a pergunta for sobre toda a loja sem especificar artista, álbum ou gênero.",
          },
          sortBy: {
            type: "string",
            enum: ["relevance", "price_asc", "price_desc", "release_desc"],
            description:
              "Ordenação dos resultados: 'price_asc' (menor preço / mais barato), 'price_desc' (maior preço / mais caro), 'release_desc' (lançamentos mais recentes), 'relevance' (relevância textual).",
          },
          format: {
            type: "string",
            enum: ["vinyl", "cd", "cassette"],
            description:
              "Formato físico pedido pelo cliente ('vinyl' para vinil/LP, 'cd', 'cassette').",
          },
          edition: {
            type: "string",
            enum: ["standard", "deluxe", "colored"],
            description: "Edição física do disco ('colored', 'deluxe', 'standard').",
          },
          isImported: {
            type: "boolean",
            description: "true para discos importados, false para nacionais.",
          },
          onSale: {
            type: "boolean",
            description: "true para listar apenas discos em promoção/oferta.",
          },
          inStockOnly: {
            type: "boolean",
            description:
              "true para retornar somente discos disponíveis em estoque. Omita ou use false em consultas gerais de preço/catálogo para informar também se algo estiver esgotado.",
          },
          minPrice: {
            type: "number",
            description: "Preço mínimo em reais (BRL).",
          },
          maxPrice: {
            type: "number",
            description: "Preço máximo em reais (BRL).",
          },
          limit: {
            type: "integer",
            description: "Quantidade máxima de discos retornados (1 a 6, padrão 4).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
      description:
        "Retorna recomendações personalizadas de discos em estoque com base no histórico de compras, lista de desejos e carrinho do cliente, excluindo títulos que ele já comprou ou salvou. Use quando o cliente pedir sugestões para ele ('me recomenda um vinil pra mim', 'baseado no meu histórico', 'o que devo ouvir').",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          genreOrMood: {
            type: "string",
            description:
              "Gênero, artista de referência ou clima musical opcional mencionado pelo cliente.",
          },
          limit: {
            type: "integer",
            description: "Quantidade de recomendações (1 a 4, padrão 4).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
      description:
        "Consulta a base oficial de políticas e guia do vinil da Spinova: frete, SEDEX/PAC, prazo de entrega, embalagem blindada, trocas, devoluções, garantia contra defeitos/empenamento, pagamento (PIX, boleto, cartão, parcelamento), pré-venda, encomendas, LGPD e cuidados com discos/gramatura 180g.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: {
            type: "string",
            description:
              "Pergunta ou tema de política/ajuda em português para pesquisar na base Spinova.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.GET_MY_ORDERS,
      description:
        "Consulta os pedidos recentes, status, datas, totais e discos já comprados pelo cliente autenticado.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.GET_MY_WISHLIST,
      description:
        "Consulta os discos salvos na lista de desejos (favoritos/wishlist) do cliente autenticado, incluindo preços e disponibilidade atualizados.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: CHAT_TOOL_NAMES.GET_MY_CART,
      description:
        "Consulta os itens atualmente no carrinho de compras do cliente autenticado, com quantidades, preços unitários e subtotal.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
    },
  },
];

export interface ParsedQueryCatalogArgs {
  query?: string;
  filter: CatalogStructuredFilter;
  limit: number;
}

export interface ParsedRecommendationsArgs {
  genreOrMood?: string;
  limit: number;
}

export interface ParsedSearchHelpArgs {
  query: string;
}

const VALID_SORT_BY = new Set([
  "relevance",
  "price_asc",
  "price_desc",
  "release_desc",
]);
const VALID_FORMATS = new Set(["vinyl", "cd", "cassette"]);
const VALID_EDITIONS = new Set(["standard", "deluxe", "colored"]);

const MAX_DESCRIPTION_CHARS = 220;

const coercePositiveNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const cleaned = value.trim().replace(/^r\$\s*/i, "").replace(",", ".");
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
};

const coerceBoolean = (value: unknown): boolean | undefined => {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return undefined;
};

const coerceLimit = (value: unknown, fallback: number, max: number): number => {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim())
        : NaN;
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(1, Math.min(max, Math.round(numeric)));
};

const coerceNonEmptyString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

export const parseQueryCatalogArgs = (
  raw: Record<string, unknown>,
): ParsedQueryCatalogArgs => {
  const query = coerceNonEmptyString(raw.query);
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

  const isImported = coerceBoolean(raw.isImported);
  if (isImported !== undefined) filter.isImported = isImported;

  const onSale = coerceBoolean(raw.onSale);
  if (onSale !== undefined) filter.onSale = onSale;

  const inStockOnly = coerceBoolean(raw.inStockOnly);
  if (inStockOnly !== undefined) filter.inStockOnly = inStockOnly;

  const minPrice = coercePositiveNumber(raw.minPrice);
  if (minPrice !== undefined) filter.minPrice = minPrice;

  const maxPrice = coercePositiveNumber(raw.maxPrice);
  if (maxPrice !== undefined) filter.maxPrice = maxPrice;

  const limit = coerceLimit(raw.limit, 4, 6);

  return { query, filter, limit };
};

export const parseRecommendationsArgs = (
  raw: Record<string, unknown>,
): ParsedRecommendationsArgs => ({
  genreOrMood: coerceNonEmptyString(raw.genreOrMood),
  limit: coerceLimit(raw.limit, 4, 4),
});

export const parseSearchHelpArgs = (
  raw: Record<string, unknown>,
  fallbackQuery: string,
): ParsedSearchHelpArgs => ({
  query: coerceNonEmptyString(raw.query) ?? fallbackQuery.trim(),
});

export const getToolActivityLabel = (
  toolName: string,
  args: Record<string, unknown>,
): { active: string; complete: string } => {
  switch (toolName) {
    case CHAT_TOOL_NAMES.QUERY_CATALOG: {
      if (args.sortBy === "price_asc") {
        return {
          active: "Buscando discos pelo menor preço...",
          complete: "Catálogo ordenado por menor preço",
        };
      }
      if (args.sortBy === "price_desc") {
        return {
          active: "Buscando discos pelo maior preço...",
          complete: "Catálogo ordenado por maior preço",
        };
      }
      if (args.sortBy === "release_desc") {
        return {
          active: "Consultando lançamentos no catálogo...",
          complete: "Lançamentos consultados",
        };
      }
      return {
        active: "Consultando catálogo Spinova...",
        complete: "Catálogo Spinova consultado",
      };
    }
    case CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS:
      return {
        active: "Analisando seu perfil musical...",
        complete: "Recomendações personalizadas preparadas",
      };
    case CHAT_TOOL_NAMES.SEARCH_STORE_HELP:
      return {
        active: "Consultando base de ajuda Spinova...",
        complete: "Políticas e guia consultados",
      };
    case CHAT_TOOL_NAMES.GET_MY_ORDERS:
      return {
        active: "Verificando seus pedidos...",
        complete: "Pedidos recentes verificados",
      };
    case CHAT_TOOL_NAMES.GET_MY_WISHLIST:
      return {
        active: "Consultando sua lista de desejos...",
        complete: "Lista de desejos consultada",
      };
    case CHAT_TOOL_NAMES.GET_MY_CART:
      return {
        active: "Consultando seu carrinho...",
        complete: "Carrinho consultado",
      };
    default:
      return {
        active: "Consultando base Spinova...",
        complete: "Consulta concluída",
      };
  }
};

const serializeProductForLlm = (product: ChatRecommendedProduct) => {
  const hasPromo =
    product.compareAtPrice !== null &&
    Number(product.compareAtPrice) > Number(product.price);
  const rawDescription = product.description?.trim();
  const description =
    rawDescription && rawDescription.length > MAX_DESCRIPTION_CHARS
      ? `${rawDescription.slice(0, MAX_DESCRIPTION_CHARS - 1).trimEnd()}…`
      : rawDescription || undefined;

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
    status: product.inStock ? "Em estoque" : "Esgotado",
    ...(product.releaseDate ? { releaseDate: product.releaseDate } : {}),
    ...(product.genre ? { genre: product.genre } : {}),
    ...(description ? { description } : {}),
  };
};

export const formatCatalogToolResult = (input: {
  products: ChatRecommendedProduct[];
  sortBy?: CatalogStructuredFilter["sortBy"];
  query?: string;
  filter: CatalogStructuredFilter;
  usedVectorFallback?: boolean;
}): string => {
  const { products, sortBy, query, filter, usedVectorFallback } = input;

  let priceSummary:
    | {
        extremeLabel: string;
        extremePriceBrl: string;
        tiedCount: number;
        tiedProducts: string[];
      }
    | undefined;

  if (
    products.length > 0 &&
    (sortBy === "price_asc" || sortBy === "price_desc")
  ) {
    const extremeProduct = products[0]!;
    const extremeNumeric = Number(extremeProduct.price);
    const tied = products.filter(
      (item) => Math.abs(Number(item.price) - extremeNumeric) < 0.005,
    );

    priceSummary = {
      extremeLabel:
        sortBy === "price_asc"
          ? "Menor preço exato encontrado na consulta ao catálogo"
          : "Maior preço exato encontrado na consulta ao catálogo",
      extremePriceBrl: formatPriceBrl(extremeProduct.price),
      tiedCount: tied.length,
      tiedProducts: tied.map((item) => `${item.title} — ${item.artist.name}`),
    };
  }

  return JSON.stringify({
    totalReturned: products.length,
    ...(query ? { query } : {}),
    ...(sortBy ? { sortBy } : {}),
    ...(Object.keys(filter).length > 0 ? { appliedFilters: filter } : {}),
    ...(priceSummary ? { priceSummary } : {}),
    ...(usedVectorFallback ? { matchedBySemanticSimilarity: true } : {}),
    products: products.map(serializeProductForLlm),
    ...(products.length === 0
      ? {
          note: "Nenhum disco encontrado no catálogo para esses critérios exatos.",
        }
      : {}),
  });
};

export const formatRecommendationsToolResult = (input: {
  products: ChatRecommendedProduct[];
  userContext: ChatUserContext | null;
  isGeneralFallback: boolean;
}): string => {
  const { products, userContext, isGeneralFallback } = input;
  return JSON.stringify({
    totalReturned: products.length,
    isGeneralFallback,
    ...(userContext
      ? {
          userProfile: {
            purchasedArtists: userContext.purchasedArtists.slice(0, 8),
            preferredGenres: userContext.preferredGenres.slice(0, 6),
          },
        }
      : {}),
    products: products.map(serializeProductForLlm),
  });
};

export const formatHelpToolResult = (chunks: RetrievedKnowledgeChunk[]): string =>
  JSON.stringify({
    totalReturned: chunks.length,
    chunks: chunks.map((chunk) => ({
      title: chunk.title,
      domain: chunk.metadata.domain ?? "Base Spinova",
      content: chunk.content,
    })),
    ...(chunks.length === 0
      ? {
          note: "Nenhum trecho de política ou ajuda encontrado para essa consulta.",
        }
      : {}),
  });

const orderDateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const formatOrderDate = (isoDate: string): string | undefined => {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return undefined;
  return orderDateFormatter.format(date);
};

export const formatOrdersToolResult = (orders: ChatOrderSummary[]): string =>
  JSON.stringify({
    totalOrders: orders.length,
    orders: orders.map((order) => ({
      code: `#${order.id.slice(0, 8).toUpperCase()}`,
      status: ORDER_STATUS_PT[order.status],
      date: formatOrderDate(order.createdAt),
      totalBrl: formatPriceBrl(order.total),
      items: order.items.map((item) => ({
        title: item.title,
        artist: item.artistName,
        quantity: item.quantity,
      })),
    })),
    ...(orders.length === 0
      ? { note: "O cliente ainda não possui pedidos registrados na Spinova." }
      : {}),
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
      if (live) return serializeProductForLlm(live);
      return {
        title: item.title,
        artist: item.artistName,
        ...(item.genre ? { genre: item.genre } : {}),
      };
    }),
    ...(input.wishlist.length === 0
      ? { note: "A lista de desejos do cliente está vazia." }
      : {}),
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
        inStock: live ? live.inStock : true,
        ...(live
          ? {
              stockQuantity: live.stockQuantity,
              ...(live.releaseDate ? { releaseDate: live.releaseDate } : {}),
              format: FORMAT_PT[live.format],
              edition: EDITION_PT[live.edition],
            }
          : {}),
      };
    }),
    ...(input.cart.length === 0
      ? { note: "O carrinho do cliente está vazio." }
      : {}),
  });
};
