import { z } from "zod";

import type { ChatToolRegistryPort } from "../../application/chat.ports.ts";
import {
  CHAT_TOOL_NAMES,
  DEFAULT_CATALOG_TOOL_LIMIT,
  MAX_CATALOG_TOOL_LIMIT,
  type ChatToolName,
  type ParsedQueryCatalogArgs,
  type ParsedRecommendationsArgs,
  type ParsedSearchHelpArgs,
  type ToolValidationResult,
} from "../../domain/chat-tools.ts";
import type {
  CatalogStructuredFilter,
  ChatToolDefinition,
} from "../../domain/chat.types.ts";

const queryCatalogSchema = z
  .strictObject({
    query: z
      .string()
      .trim()
      .optional()
      .describe(
        "Artista, álbum ou estilo musical (omita em consultas gerais da loja).",
      ),
    sortBy: z
      .enum(["relevance", "price_asc", "price_desc", "release_desc"])
      .optional()
      .describe(
        "Ordenação: price_asc, price_desc, release_desc ou relevance.",
      ),
    format: z.enum(["vinyl", "cd", "cassette"]).optional(),
    edition: z.enum(["standard", "deluxe", "colored"]).optional(),
    isImported: z.boolean().optional(),
    onSale: z.boolean().optional(),
    inStockOnly: z.boolean().optional(),
    minPrice: z
      .number()
      .min(0, "Parâmetro 'minPrice' deve ser >= 0.")
      .optional()
      .describe("Preço mínimo em BRL."),
    maxPrice: z
      .number()
      .gt(0, "Parâmetro 'maxPrice' deve ser > 0.")
      .optional()
      .describe("Preço máximo em BRL."),
    limit: z
      .number()
      .int("Parâmetro 'limit' deve ser um número inteiro válido.")
      .min(1, "Parâmetro 'limit' deve ser >= 1.")
      .max(MAX_CATALOG_TOOL_LIMIT, `Parâmetro 'limit' deve ser <= ${MAX_CATALOG_TOOL_LIMIT}.`)
      .optional()
      .describe(
        `Quantidade máxima (1 a ${MAX_CATALOG_TOOL_LIMIT}, padrão ${DEFAULT_CATALOG_TOOL_LIMIT}).`,
      ),
  })
  .refine(
    (data) =>
      data.minPrice === undefined ||
      data.maxPrice === undefined ||
      data.minPrice <= data.maxPrice,
    {
      message: "Parâmetro 'minPrice' não pode ser maior que 'maxPrice'.",
    },
  );

const recommendationsSchema = z.strictObject({
  genreOrMood: z
    .string()
    .trim()
    .optional()
    .describe("Gênero, artista de referência ou clima musical opcional."),
  limit: z
    .number()
    .int("Parâmetro 'limit' deve ser um número inteiro válido.")
    .min(1, "Parâmetro 'limit' deve ser >= 1.")
    .max(MAX_CATALOG_TOOL_LIMIT, `Parâmetro 'limit' deve ser <= ${MAX_CATALOG_TOOL_LIMIT}.`)
    .optional()
    .describe(
      `Quantidade (1 a ${MAX_CATALOG_TOOL_LIMIT}, padrão ${DEFAULT_CATALOG_TOOL_LIMIT}).`,
    ),
});

const searchHelpSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1, "Parâmetro 'query' não pode ser vazio.")
    .describe("Tema ou pergunta em português."),
});

const emptyToolSchema = z.strictObject({});

interface ToolEntry {
  name: ChatToolName;
  description: string;
  schema: z.ZodType;
}

const TOOL_ENTRIES: readonly ToolEntry[] = [
  {
    name: CHAT_TOOL_NAMES.QUERY_CATALOG,
    description:
      "Consulta o catálogo ao vivo da Spinova (vinis, CDs e cassetes). Use para produtos, artistas, álbuns, gêneros, preços, lançamentos, promoções, edições ou estoque. Para consultas gerais da loja, omita 'query' e use 'sortBy' e filtros.",
    schema: queryCatalogSchema,
  },
  {
    name: CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
    description:
      "Recomenda discos em estoque com base no histórico de compras, wishlist e carrinho do cliente, excluindo itens já adquiridos ou salvos.",
    schema: recommendationsSchema,
  },
  {
    name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
    description:
      "Consulta políticas oficiais e guia do vinil da Spinova: frete, SEDEX/PAC, prazo, embalagem Mailing Armor, trocas, devoluções, garantia, pagamento/PIX, pré-venda, LGPD e cuidados/180g.",
    schema: searchHelpSchema,
  },
  {
    name: CHAT_TOOL_NAMES.GET_MY_ORDERS,
    description:
      "Consulta pedidos recentes, status, datas, totais e itens do cliente autenticado.",
    schema: emptyToolSchema,
  },
  {
    name: CHAT_TOOL_NAMES.GET_MY_WISHLIST,
    description:
      "Consulta discos na lista de desejos do cliente autenticado com preços e estoque atuais.",
    schema: emptyToolSchema,
  },
  {
    name: CHAT_TOOL_NAMES.GET_MY_CART,
    description:
      "Consulta itens atuais no carrinho do cliente autenticado com quantidades e subtotal.",
    schema: emptyToolSchema,
  },
];

const toOpenAiParameters = (schema: z.ZodType): Record<string, unknown> => {
  const jsonSchema = z.toJSONSchema(schema, {
    unrepresentable: "any",
  }) as Record<string, unknown>;
  const { $schema: _ignored, ...parameters } = jsonSchema;
  return parameters;
};

const BOOLEAN_KEYS = new Set(["isImported", "onSale", "inStockOnly"]);
const NUMBER_KEYS = new Set(["minPrice", "maxPrice"]);
const OPTIONAL_STRING_KEYS = new Set([
  "query",
  "genreOrMood",
  "sortBy",
  "format",
  "edition",
]);

const normalizeRawArgs = (
  raw: Record<string, unknown>,
  options?: {
    clampLimit?: boolean;
    optionalStringKeys?: Set<string>;
    fallbackQuery?: string;
  },
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  const optionalStrings = options?.optionalStringKeys ?? OPTIONAL_STRING_KEYS;

  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;

    if (
      typeof value === "string" &&
      optionalStrings.has(key) &&
      value.trim().length === 0
    ) {
      continue;
    }

    if (BOOLEAN_KEYS.has(key) && typeof value === "string") {
      const lowered = value.trim().toLowerCase();
      if (lowered === "true") {
        out[key] = true;
        continue;
      }
      if (lowered === "false") {
        out[key] = false;
        continue;
      }
    }

    if (NUMBER_KEYS.has(key) && typeof value === "string") {
      const trimmed = value.trim();
      const parsed = trimmed.length > 0 ? Number(trimmed) : Number.NaN;
      if (Number.isFinite(parsed)) {
        out[key] = parsed;
        continue;
      }
    }

    if (key === "limit" && options?.clampLimit) {
      const numeric =
        typeof value === "number"
          ? value
          : typeof value === "string" && value.trim().length > 0
            ? Number(value.trim())
            : Number.NaN;
      if (Number.isFinite(numeric)) {
        const rounded = Math.round(numeric);
        out[key] =
          rounded > MAX_CATALOG_TOOL_LIMIT ? MAX_CATALOG_TOOL_LIMIT : rounded;
        continue;
      }
    }

    out[key] = value;
  }

  if (options?.fallbackQuery && out.query === undefined) {
    const fallback = options.fallbackQuery.trim();
    if (fallback.length > 0) {
      out.query = fallback;
    }
  }

  return out;
};

const formatZodIssues = (
  error: z.ZodError,
  allowedKeys: string[],
): string[] =>
  error.issues.map((issue) => {
    const field = issue.path.length > 0 ? issue.path.join(".") : null;

    if (issue.code === "unrecognized_keys") {
      return `Parâmetro(s) não suportado(s): ${issue.keys.map((k) => `'${k}'`).join(", ")}. Parâmetros aceitos: ${allowedKeys.join(", ")}.`;
    }

    if (issue.code === "invalid_value" && field) {
      const values = Array.isArray(issue.values) ? issue.values : [];
      return `Parâmetro '${field}' inválido. Valores aceitos: ${values.join(", ")}.`;
    }

    if (issue.code === "invalid_type" && field) {
      return `Parâmetro '${field}' com tipo inválido (${issue.message}).`;
    }

    if (field && !issue.message.includes(`'${field}'`)) {
      return `Parâmetro '${field}': ${issue.message}`;
    }

    return issue.message;
  });

const QUERY_CATALOG_KEYS = Object.keys(queryCatalogSchema.shape);
const RECOMMENDATIONS_KEYS = Object.keys(recommendationsSchema.shape);
const SEARCH_HELP_KEYS = Object.keys(searchHelpSchema.shape);

export class ZodChatToolRegistry implements ChatToolRegistryPort {
  public readonly definitions: ChatToolDefinition[];

  constructor() {
    this.definitions = TOOL_ENTRIES.map((entry) => ({
      type: "function",
      function: {
        name: entry.name,
        description: entry.description,
        parameters: toOpenAiParameters(entry.schema),
      },
    }));
  }

  parseQueryCatalogArgs(
    raw: Record<string, unknown>,
  ): ToolValidationResult<ParsedQueryCatalogArgs> {
    const normalized = normalizeRawArgs(raw, { clampLimit: true });
    const parsed = queryCatalogSchema.safeParse(normalized);
    if (!parsed.success) {
      return {
        ok: false,
        issues: formatZodIssues(parsed.error, QUERY_CATALOG_KEYS),
      };
    }

    const data = parsed.data;
    const filter: CatalogStructuredFilter = {};
    if (data.sortBy !== undefined) filter.sortBy = data.sortBy;
    if (data.format !== undefined) filter.format = data.format;
    if (data.edition !== undefined) filter.edition = data.edition;
    if (data.isImported !== undefined) filter.isImported = data.isImported;
    if (data.onSale !== undefined) filter.onSale = data.onSale;
    if (data.inStockOnly !== undefined) filter.inStockOnly = data.inStockOnly;
    if (data.minPrice !== undefined) filter.minPrice = data.minPrice;
    if (data.maxPrice !== undefined) filter.maxPrice = data.maxPrice;

    return {
      ok: true,
      data: {
        query: data.query,
        filter,
        limit: data.limit ?? DEFAULT_CATALOG_TOOL_LIMIT,
      },
    };
  }

  parseRecommendationsArgs(
    raw: Record<string, unknown>,
  ): ToolValidationResult<ParsedRecommendationsArgs> {
    const normalized = normalizeRawArgs(raw, {
      clampLimit: true,
      optionalStringKeys: new Set(["genreOrMood"]),
    });
    const parsed = recommendationsSchema.safeParse(normalized);
    if (!parsed.success) {
      return {
        ok: false,
        issues: formatZodIssues(parsed.error, RECOMMENDATIONS_KEYS),
      };
    }

    return {
      ok: true,
      data: {
        genreOrMood: parsed.data.genreOrMood,
        limit: parsed.data.limit ?? DEFAULT_CATALOG_TOOL_LIMIT,
      },
    };
  }

  parseSearchHelpArgs(
    raw: Record<string, unknown>,
    fallbackQuery: string,
  ): ToolValidationResult<ParsedSearchHelpArgs> {
    const normalized = normalizeRawArgs(raw, {
      optionalStringKeys: new Set(["query"]),
      fallbackQuery,
    });
    const parsed = searchHelpSchema.safeParse(normalized);
    if (!parsed.success) {
      return {
        ok: false,
        issues: formatZodIssues(parsed.error, SEARCH_HELP_KEYS),
      };
    }

    return {
      ok: true,
      data: { query: parsed.data.query },
    };
  }
}

export const defaultChatToolRegistry = new ZodChatToolRegistry();
export const CHAT_TOOLS: ChatToolDefinition[] =
  defaultChatToolRegistry.definitions;
