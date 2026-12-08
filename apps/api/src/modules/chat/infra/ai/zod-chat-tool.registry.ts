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
import type { ChatToolDefinition } from "../../domain/chat.types.ts";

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
    minPrice: z.number().min(0).optional().describe("Preço mínimo em BRL."),
    maxPrice: z.number().gt(0).optional().describe("Preço máximo em BRL."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_CATALOG_TOOL_LIMIT)
      .optional()
      .describe("Quantidade máxima (1 a 6, padrão 4)."),
  })
  .refine(
    (d) =>
      d.minPrice === undefined ||
      d.maxPrice === undefined ||
      d.minPrice <= d.maxPrice,
    { message: "minPrice não pode ser maior que maxPrice." },
  );

const recommendationsSchema = z.strictObject({
  genreOrMood: z
    .string()
    .trim()
    .optional()
    .describe("Gênero, artista de referência ou clima musical opcional."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_CATALOG_TOOL_LIMIT)
    .optional()
    .describe("Quantidade (1 a 6, padrão 4)."),
});

const searchHelpSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .describe("Tema ou pergunta em português."),
});

const emptyToolSchema = z.strictObject({});

const TOOL_ENTRIES: ReadonlyArray<{
  name: ChatToolName;
  description: string;
  schema: z.ZodType;
}> = [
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
  const { $schema: _, ...parameters } = z.toJSONSchema(schema, {
    unrepresentable: "any",
  }) as Record<string, unknown>;
  return parameters;
};

const stripNullish = (raw: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(raw).filter(([, v]) => v !== undefined && v !== null),
  );

const toIssues = (error: z.ZodError): string[] =>
  error.issues.map((issue) =>
    issue.path.length > 0
      ? `${issue.path.join(".")}: ${issue.message}`
      : issue.message,
  );

export class ZodChatToolRegistry implements ChatToolRegistryPort {
  public readonly definitions: ChatToolDefinition[] = TOOL_ENTRIES.map(
    (entry) => ({
      type: "function",
      function: {
        name: entry.name,
        description: entry.description,
        parameters: toOpenAiParameters(entry.schema),
      },
    }),
  );

  parseQueryCatalogArgs(
    raw: Record<string, unknown>,
  ): ToolValidationResult<ParsedQueryCatalogArgs> {
    const parsed = queryCatalogSchema.safeParse(stripNullish(raw));
    if (!parsed.success) {
      return { ok: false, issues: toIssues(parsed.error) };
    }

    const { query, limit, ...filter } = parsed.data;
    return {
      ok: true,
      data: {
        query: query || undefined,
        filter,
        limit: limit ?? DEFAULT_CATALOG_TOOL_LIMIT,
      },
    };
  }

  parseRecommendationsArgs(
    raw: Record<string, unknown>,
  ): ToolValidationResult<ParsedRecommendationsArgs> {
    const parsed = recommendationsSchema.safeParse(stripNullish(raw));
    if (!parsed.success) {
      return { ok: false, issues: toIssues(parsed.error) };
    }

    return {
      ok: true,
      data: {
        genreOrMood: parsed.data.genreOrMood || undefined,
        limit: parsed.data.limit ?? DEFAULT_CATALOG_TOOL_LIMIT,
      },
    };
  }

  parseSearchHelpArgs(
    raw: Record<string, unknown>,
    fallbackQuery: string,
  ): ToolValidationResult<ParsedSearchHelpArgs> {
    const cleaned = stripNullish(raw);
    if (!cleaned.query && fallbackQuery.trim()) {
      cleaned.query = fallbackQuery.trim();
    }

    const parsed = searchHelpSchema.safeParse(cleaned);
    if (!parsed.success) {
      return { ok: false, issues: toIssues(parsed.error) };
    }

    return { ok: true, data: { query: parsed.data.query } };
  }
}

export const defaultChatToolRegistry = new ZodChatToolRegistry();
export const CHAT_TOOLS: ChatToolDefinition[] =
  defaultChatToolRegistry.definitions;
