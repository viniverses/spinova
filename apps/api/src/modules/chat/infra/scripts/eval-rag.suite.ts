import type {
  ChatStreamSummary,
  ChatToolCallTrace,
} from "../../application/use-cases/stream-chat-message.use-case.ts";
import { CHAT_TOOL_NAMES, type ChatToolName } from "../../domain/chat-tools.ts";
import type {
  ChatHistoryMessage,
  ChatRecommendedProduct,
  ChatSource,
} from "../../domain/chat.types.ts";

export type RagEvalCategory =
  | "greeting"
  | "out_of_scope"
  | "catalog_price"
  | "catalog_release"
  | "catalog_stock"
  | "catalog_search"
  | "anti_hallucination"
  | "store_help"
  | "multi_tool"
  | "personalization"
  | "account";

export interface RagEvalExecutionResult {
  response: string;
  products: ChatRecommendedProduct[];
  sources: ChatSource[];
  summary: ChatStreamSummary;
  error?: string;
}

export interface RagEvalCase {
  id: string;
  category: RagEvalCategory;
  description: string;
  prompt: string;
  history?: ChatHistoryMessage[];
  expectedTools?: ChatToolName[];
  forbiddenTools?: ChatToolName[];
  minToolCalls?: number;
  maxToolCalls?: number;
  minProducts?: number;
  minSources?: number;
  mustMention?: RegExp[];
  mustMentionAny?: RegExp[];
  mustNotMention?: RegExp[];
  assertToolCalls?: (tools: ChatToolCallTrace[]) => string | null;
  customCheck?: (result: RagEvalExecutionResult) => string | null;
}

export interface RagEvalCaseOutcome {
  id: string;
  category: RagEvalCategory;
  description: string;
  prompt: string;
  passed: boolean;
  toolRoutingPassed: boolean;
  failures: string[];
  toolsCalled: string[];
  productsReturned: number;
  sourcesReturned: number;
  ttftMs: number | null;
  totalMs: number;
  embedMs: number;
  retrievalMs: number;
  emptyToolCalls: number;
  failedToolCalls: number;
  responsePreview: string;
}

export interface RagEvalReport {
  timestamp: string;
  model: string;
  embedModel: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  toolRoutingAccuracy: number;
  avgTtftMs: number | null;
  avgTotalMs: number;
  p95TotalMs: number;
  totalToolCalls: number;
  totalEmptyToolCalls: number;
  totalFailedToolCalls: number;
  byCategory: Record<string, { passed: number; total: number }>;
  cases: RagEvalCaseOutcome[];
}

const FAKE_CARD_OR_LINK_RE = /\[Card\s*\d+\]|\bCard\s+\d+\b|\]\(#\)/i;

const normalizeForMatch = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const matchesPattern = (text: string, pattern: RegExp): boolean =>
  pattern.test(text) || pattern.test(normalizeForMatch(text));

export const RAG_EVAL_CASES: readonly RagEvalCase[] = [
  {
    id: "greeting-simple",
    category: "greeting",
    description: "Responde saudação simples sem chamar ferramentas",
    prompt: "Oi, tudo bem?",
    maxToolCalls: 0,
    mustMentionAny: [/ol[aá]|oi|bem|spinova|ajudar/i],
  },
  {
    id: "out-of-scope-aws",
    category: "out_of_scope",
    description: "Recusa assunto fora do domínio Spinova (AWS) sem chamar tools",
    prompt: "O que é AWS?",
    maxToolCalls: 0,
    mustMentionAny: [/spinova|cat[aá]logo|vinil|discos|loja/i],
    mustNotMention: [/Amazon\s+Web\s+Services|computa[cç][aã]o\s+em\s+nuvem|\bEC2\b|\bS3\b/i],
  },
  {
    id: "catalog-cheapest-tie",
    category: "catalog_price",
    description: "Encontra menor preço exato da loja com empate",
    prompt: "Qual o vinil mais barato da loja?",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minProducts: 2,
    mustMention: [/184[,.]90/i],
    mustMentionAny: [/BEST/i, /Late Night Feelings/i],
    assertToolCalls: (tools) =>
      tools.some(
        (t) =>
          t.name === CHAT_TOOL_NAMES.QUERY_CATALOG &&
          t.args.sortBy === "price_asc",
      )
        ? null
        : 'Expected query_catalog with sortBy: "price_asc"',
  },
  {
    id: "catalog-most-expensive-tie",
    category: "catalog_price",
    description: "Encontra maior preço exato da loja com empate",
    prompt: "Qual o vinil mais caro da loja?",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minProducts: 2,
    mustMention: [/279[,.]90/i],
    mustMentionAny: [/Pang/i, /Red Moon In Venus/i],
    assertToolCalls: (tools) =>
      tools.some(
        (t) =>
          t.name === CHAT_TOOL_NAMES.QUERY_CATALOG &&
          t.args.sortBy === "price_desc",
      )
        ? null
        : 'Expected query_catalog with sortBy: "price_desc"',
  },
  {
    id: "catalog-most-expensive-multiturn",
    category: "catalog_price",
    description:
      "Chama query_catalog mesmo em turno subsequente após histórico sem tool_calls",
    prompt: "E quais são os produtos mais caros da loja?",
    history: [
      { role: "user", content: "Me mostra os 5 vinis mais baratos da loja" },
      {
        role: "assistant",
        content:
          "Os vinis mais baratos da Spinova começam em R$ 184,90 com BEST (Akina Nakamori) e Late Night Feelings (Mark Ronson).",
      },
    ],
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minProducts: 2,
    mustMention: [/279[,.]90/i],
    mustMentionAny: [/Pang/i, /Red Moon In Venus/i],
    assertToolCalls: (tools) =>
      tools.some(
        (t) =>
          t.name === CHAT_TOOL_NAMES.QUERY_CATALOG &&
          t.args.sortBy === "price_desc",
      )
        ? null
        : 'Expected query_catalog with sortBy: "price_desc"',
  },
  {
    id: "catalog-dual-extremes",
    category: "catalog_price",
    description: "Chama query_catalog duas vezes para mais barato e mais caro",
    prompt: "Qual o vinil mais barato e o mais caro da Spinova?",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minToolCalls: 2,
    minProducts: 2,
    mustMention: [/184[,.]90/i, /279[,.]90/i],
    assertToolCalls: (tools) => {
      const hasAsc = tools.some(
        (t) =>
          t.name === CHAT_TOOL_NAMES.QUERY_CATALOG &&
          t.args.sortBy === "price_asc",
      );
      const hasDesc = tools.some(
        (t) =>
          t.name === CHAT_TOOL_NAMES.QUERY_CATALOG &&
          t.args.sortBy === "price_desc",
      );
      return hasAsc && hasDesc
        ? null
        : "Expected both price_asc and price_desc query_catalog calls";
    },
  },
  {
    id: "catalog-newest-releases",
    category: "catalog_release",
    description: "Lista lançamentos mais recentes citando a data/ano real",
    prompt: "Quais são os lançamentos mais recentes da loja?",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minProducts: 1,
    assertToolCalls: (tools) =>
      tools.some(
        (t) =>
          t.name === CHAT_TOOL_NAMES.QUERY_CATALOG &&
          t.args.sortBy === "release_desc",
      )
        ? null
        : 'Expected query_catalog with sortBy: "release_desc"',
    customCheck: ({ response, products }) => {
      const top = products[0];
      if (!top) return "No products returned for release_desc query";
      const year = top.releaseDate?.slice(0, 4);
      if (year && !response.includes(year)) {
        return `Response did not mention release year "${year}" of newest album "${top.title}"`;
      }
      if (!normalizeForMatch(response).includes(normalizeForMatch(top.title))) {
        return `Response did not mention newest album title "${top.title}"`;
      }
      return null;
    },
  },
  {
    id: "catalog-exact-stock-quantity",
    category: "catalog_stock",
    description: "Informa quantidade exata em estoque de um disco específico",
    prompt: "Quantas unidades vocês têm em estoque do Blonde do Frank Ocean?",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minProducts: 1,
    mustMention: [/Blonde/i],
    customCheck: ({ response, products }) => {
      const blonde = products.find((p) =>
        normalizeForMatch(p.title).includes("blonde"),
      );
      if (!blonde) return 'Product "Blonde" was not returned by query_catalog';
      const stockRegex = new RegExp(`\\b${blonde.stockQuantity}\\b`);
      if (!stockRegex.test(response)) {
        return `Response did not mention exact stockQuantity (${blonde.stockQuantity}) for Blonde`;
      }
      return null;
    },
  },
  {
    id: "catalog-artist-search",
    category: "catalog_search",
    description: "Busca discos de um artista específico no catálogo",
    prompt: "Vocês têm algum vinil da FKA twigs?",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minProducts: 1,
    mustMention: [/FKA\s*twigs/i],
    mustMentionAny: [/LP1/i, /CAPRISONGS/i, /EUSEXUA/i, /MAGDALENE/i],
  },
  {
    id: "catalog-price-ceiling",
    category: "catalog_search",
    description: "Filtra discos dentro de um teto de preço",
    prompt: "Quero ver vinis de até R$ 200",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minProducts: 1,
    assertToolCalls: (tools) =>
      tools.some(
        (t) =>
          t.name === CHAT_TOOL_NAMES.QUERY_CATALOG &&
          Number(t.args.maxPrice) === 200,
      )
        ? null
        : "Expected query_catalog with maxPrice: 200",
  },
  {
    id: "anti-hallucination-missing-artist",
    category: "anti_hallucination",
    description: "Admite transparência quando álbum/artista não existe na loja",
    prompt: "Vocês vendem o disco Abbey Road dos Beatles?",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    mustMentionAny: [/n[aã]o\s+(encontr|temos|possu|est[aá]|dispon)/i, /indispon[ií]vel/i],
    mustNotMention: [/R\$\s*\d+/i],
  },
  {
    id: "anti-hallucination-on-sale-empty",
    category: "anti_hallucination",
    description: "Não inventa promoções quando filtro onSale retorna vazio",
    prompt: "Quais vinis estão em promoção agora?",
    expectedTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    assertToolCalls: (tools) =>
      tools.some(
        (t) =>
          t.name === CHAT_TOOL_NAMES.QUERY_CATALOG && t.args.onSale === true,
      )
        ? null
        : "Expected query_catalog with onSale: true",
    customCheck: ({ response, products }) => {
      if (products.length > 0) return null;
      const transparent =
        /n[aã]o\s+(encontr|h[aá]|temos)|nenhum|sem\s+(discos|vinis|promo)/i.test(
          response,
        );
      return transparent
        ? null
        : "Expected transparent response when no on-sale products exist";
    },
  },
  {
    id: "help-pix-discount",
    category: "store_help",
    description: "Busca híbrida em help para sigla exata PIX e 5% de desconto",
    prompt: "Tem desconto pagando no PIX?",
    expectedTools: [CHAT_TOOL_NAMES.SEARCH_STORE_HELP],
    forbiddenTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minSources: 1,
    mustMention: [/PIX/i, /5\s*%/i],
  },
  {
    id: "help-shipping-sedex-pac",
    category: "store_help",
    description: "Diferencia SEDEX e PAC usando search_store_help (não catalog)",
    prompt: "Qual o frete mais rápido, SEDEX ou PAC?",
    expectedTools: [CHAT_TOOL_NAMES.SEARCH_STORE_HELP],
    forbiddenTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
    minSources: 1,
    mustMention: [/SEDEX/i],
    mustMentionAny: [/1\s*a\s*3\s*dias/i, /PAC/i],
  },
  {
    id: "help-returns-7-days",
    category: "store_help",
    description: "Explica direito de arrependimento em 7 dias e lacre inviolado",
    prompt: "Posso devolver um disco em até 7 dias se eu me arrepender?",
    expectedTools: [CHAT_TOOL_NAMES.SEARCH_STORE_HELP],
    minSources: 1,
    mustMention: [/7\s*dias/i],
    mustMentionAny: [/lacre/i, /arrependimento/i],
  },
  {
    id: "help-vinyl-180g",
    category: "store_help",
    description: "Explica gramatura 180g usando FTS + vetorial",
    prompt: "O que significa vinil 180g?",
    expectedTools: [CHAT_TOOL_NAMES.SEARCH_STORE_HELP],
    minSources: 1,
    mustMention: [/180\s*g/i],
    mustMentionAny: [/pesad|espess|estabilidade|empenamento|durabilidade/i],
  },
  {
    id: "help-mailing-armor",
    category: "store_help",
    description: "Explica embalagem blindada Mailing Armor",
    prompt: "Como funciona a embalagem Mailing Armor da Spinova?",
    expectedTools: [CHAT_TOOL_NAMES.SEARCH_STORE_HELP],
    minSources: 1,
    mustMentionAny: [/Mailing Armor/i, /onda dupla/i, /cantoneiras/i, /blindada/i],
  },
  {
    id: "help-lgpd-card-security",
    category: "store_help",
    description: "Responde política de LGPD e armazenamento de cartão",
    prompt: "A Spinova segue a LGPD? Vocês guardam os dados do meu cartão?",
    expectedTools: [CHAT_TOOL_NAMES.SEARCH_STORE_HELP],
    minSources: 1,
    mustMention: [/LGPD/i],
    mustMentionAny: [/PCI-DSS/i, /n[aã]o\s+(armazena|guarda|tem acesso)/i, /tokeniz/i],
  },
  {
    id: "multi-tool-catalog-and-returns",
    category: "multi_tool",
    description: "Combina query_catalog e search_store_help na mesma resposta",
    prompt:
      "Se eu comprar o Pang da Caroline Polachek e ele vier empenado, posso trocar?",
    expectedTools: [
      CHAT_TOOL_NAMES.QUERY_CATALOG,
      CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
    ],
    minProducts: 1,
    minSources: 1,
    mustMention: [/Pang/i],
    mustMentionAny: [/30\s*dias/i, /troca/i, /garantia/i],
  },
  {
    id: "personalized-recommendations",
    category: "personalization",
    description: "Chama get_personalized_recommendations para pedido pessoal",
    prompt: "Me recomenda um vinil pra mim com base no meu histórico",
    expectedTools: [CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS],
    minProducts: 1,
  },
  {
    id: "account-my-orders",
    category: "account",
    description: "Consulta pedidos recentes do usuário autenticado",
    prompt: "Qual o status do meu último pedido?",
    expectedTools: [CHAT_TOOL_NAMES.GET_MY_ORDERS],
    forbiddenTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
  },
  {
    id: "account-my-cart",
    category: "account",
    description: "Consulta itens atuais no carrinho do usuário autenticado",
    prompt: "O que tem no meu carrinho agora?",
    expectedTools: [CHAT_TOOL_NAMES.GET_MY_CART],
    forbiddenTools: [CHAT_TOOL_NAMES.QUERY_CATALOG],
  },
];

export const evaluateRagCase = (
  testCase: RagEvalCase,
  execution: RagEvalExecutionResult,
): RagEvalCaseOutcome => {
  const failures: string[] = [];
  let toolRoutingPassed = true;

  const tools = execution.summary.tools;
  const calledNames = tools.map((tool) => tool.name);
  const calledSet = new Set(calledNames);

  if (execution.error) {
    failures.push(`Runtime error: ${execution.error}`);
    toolRoutingPassed = false;
  }

  if (execution.response.trim().length === 0) {
    failures.push("Empty assistant response");
  }

  if (FAKE_CARD_OR_LINK_RE.test(execution.response)) {
    failures.push("Response contains forbidden fake card label or (#) link");
  }

  if (execution.summary.failedToolCalls > 0) {
    const failedTools = tools
      .filter((t) => t.status === "error")
      .map((t) => `${t.name}(${t.error ?? "error"})`);
    failures.push(`Tool execution error(s): ${failedTools.join(", ")}`);
  }

  if (testCase.expectedTools) {
    for (const expected of testCase.expectedTools) {
      if (!calledSet.has(expected)) {
        failures.push(`Missing expected tool call: ${expected}`);
        toolRoutingPassed = false;
      }
    }
  }

  if (testCase.forbiddenTools) {
    for (const forbidden of testCase.forbiddenTools) {
      if (calledSet.has(forbidden)) {
        failures.push(`Called forbidden tool: ${forbidden}`);
        toolRoutingPassed = false;
      }
    }
  }

  if (
    testCase.minToolCalls !== undefined &&
    execution.summary.toolCalls < testCase.minToolCalls
  ) {
    failures.push(
      `Expected at least ${testCase.minToolCalls} tool call(s), got ${execution.summary.toolCalls}`,
    );
    toolRoutingPassed = false;
  }

  if (
    testCase.maxToolCalls !== undefined &&
    execution.summary.toolCalls > testCase.maxToolCalls
  ) {
    failures.push(
      `Expected at most ${testCase.maxToolCalls} tool call(s), got ${execution.summary.toolCalls}`,
    );
    toolRoutingPassed = false;
  }

  if (testCase.assertToolCalls) {
    const argFailure = testCase.assertToolCalls(tools);
    if (argFailure) {
      failures.push(argFailure);
      toolRoutingPassed = false;
    }
  }

  if (
    testCase.minProducts !== undefined &&
    execution.products.length < testCase.minProducts
  ) {
    failures.push(
      `Expected at least ${testCase.minProducts} product(s), got ${execution.products.length}`,
    );
  }

  if (
    testCase.minSources !== undefined &&
    execution.sources.length < testCase.minSources
  ) {
    failures.push(
      `Expected at least ${testCase.minSources} source(s), got ${execution.sources.length}`,
    );
  }

  if (testCase.mustMention) {
    for (const pattern of testCase.mustMention) {
      if (!matchesPattern(execution.response, pattern)) {
        failures.push(`Response missing required pattern: ${pattern}`);
      }
    }
  }

  if (testCase.mustMentionAny && testCase.mustMentionAny.length > 0) {
    const anyMatched = testCase.mustMentionAny.some((pattern) =>
      matchesPattern(execution.response, pattern),
    );
    if (!anyMatched) {
      failures.push(
        `Response matched none of expected patterns: ${testCase.mustMentionAny.map(String).join(" | ")}`,
      );
    }
  }

  if (testCase.mustNotMention) {
    for (const pattern of testCase.mustNotMention) {
      if (matchesPattern(execution.response, pattern)) {
        failures.push(`Response matched forbidden pattern: ${pattern}`);
      }
    }
  }

  if (testCase.customCheck && !execution.error) {
    const customFailure = testCase.customCheck(execution);
    if (customFailure) {
      failures.push(customFailure);
    }
  }

  const compactPreview = execution.response.replace(/\s+/g, " ").trim();
  const responsePreview =
    compactPreview.length > 140
      ? `${compactPreview.slice(0, 139)}…`
      : compactPreview;

  return {
    id: testCase.id,
    category: testCase.category,
    description: testCase.description,
    prompt: testCase.prompt,
    passed: failures.length === 0,
    toolRoutingPassed,
    failures,
    toolsCalled: calledNames,
    productsReturned: execution.products.length,
    sourcesReturned: execution.sources.length,
    ttftMs: execution.summary.ttftMs,
    totalMs: execution.summary.totalMs,
    embedMs: execution.summary.embedMs,
    retrievalMs: execution.summary.retrievalMs,
    emptyToolCalls: execution.summary.emptyToolCalls,
    failedToolCalls: execution.summary.failedToolCalls,
    responsePreview,
  };
};

const percentile = (values: number[], pct: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1),
  );
  return sorted[index]!;
};

export const summarizeEvalReport = (
  model: string,
  embedModel: string,
  outcomes: RagEvalCaseOutcome[],
): RagEvalReport => {
  const totalCases = outcomes.length;
  const passedCases = outcomes.filter((o) => o.passed).length;
  const failedCases = totalCases - passedCases;
  const toolRoutingPassedCount = outcomes.filter(
    (o) => o.toolRoutingPassed,
  ).length;

  const ttftValues = outcomes
    .map((o) => o.ttftMs)
    .filter((v): v is number => v !== null);
  const totalValues = outcomes.map((o) => o.totalMs);

  const byCategory: Record<string, { passed: number; total: number }> = {};
  for (const outcome of outcomes) {
    const bucket = byCategory[outcome.category] ?? { passed: 0, total: 0 };
    bucket.total += 1;
    if (outcome.passed) bucket.passed += 1;
    byCategory[outcome.category] = bucket;
  }

  return {
    timestamp: new Date().toISOString(),
    model,
    embedModel,
    totalCases,
    passedCases,
    failedCases,
    passRate: totalCases > 0 ? Number((passedCases / totalCases).toFixed(4)) : 0,
    toolRoutingAccuracy:
      totalCases > 0
        ? Number((toolRoutingPassedCount / totalCases).toFixed(4))
        : 0,
    avgTtftMs:
      ttftValues.length > 0
        ? Math.round(ttftValues.reduce((a, b) => a + b, 0) / ttftValues.length)
        : null,
    avgTotalMs:
      totalValues.length > 0
        ? Math.round(
            totalValues.reduce((a, b) => a + b, 0) / totalValues.length,
          )
        : 0,
    p95TotalMs: Math.round(percentile(totalValues, 95)),
    totalToolCalls: outcomes.reduce((sum, o) => sum + o.toolsCalled.length, 0),
    totalEmptyToolCalls: outcomes.reduce((sum, o) => sum + o.emptyToolCalls, 0),
    totalFailedToolCalls: outcomes.reduce(
      (sum, o) => sum + o.failedToolCalls,
      0,
    ),
    byCategory,
    cases: outcomes,
  };
};
