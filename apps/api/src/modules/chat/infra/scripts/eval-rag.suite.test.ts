import { describe, expect, it } from "vitest";

import type { ChatStreamSummary } from "../../application/use-cases/stream-chat-message.use-case.ts";
import { CHAT_TOOL_NAMES } from "../../domain/chat-tools.ts";
import type { ChatRecommendedProduct } from "../../domain/chat.types.ts";
import {
  RAG_EVAL_CASES,
  evaluateRagCase,
  summarizeEvalReport,
} from "./eval-rag.suite.ts";

const validToolNames = new Set<string>(Object.values(CHAT_TOOL_NAMES));

const makeSummary = (
  overrides: Partial<ChatStreamSummary> = {},
): ChatStreamSummary => ({
  rounds: 2,
  embedMs: 25,
  retrievalMs: 12,
  ttftMs: 420,
  totalMs: 1200,
  toolCalls: 1,
  emptyToolCalls: 0,
  failedToolCalls: 0,
  tools: [],
  sources: 0,
  products: 0,
  ...overrides,
});

const blondeProduct: ChatRecommendedProduct = {
  id: "prod-blonde",
  title: "Blonde",
  artist: { id: "art-frank", name: "Frank Ocean", slug: "frank-ocean" },
  price: "266.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 11,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "2016-08-20",
  image: null,
};

const newestReleaseProduct: ChatRecommendedProduct = {
  id: "prod-nin",
  title: "Nine Inch Noize",
  artist: {
    id: "art-nin",
    name: "Nine Inch Nails & Boys Noize",
    slug: "nine-inch-nails-and-boys-noize",
  },
  price: "252.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 10,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "2026-04-17",
  image: null,
};

describe("RAG eval suite", () => {
  it("defines 20 unique, well-formed evaluation cases covering all tools", () => {
    expect(RAG_EVAL_CASES.length).toBe(20);

    const ids = new Set<string>();
    const coveredTools = new Set<string>();

    for (const testCase of RAG_EVAL_CASES) {
      expect(ids.has(testCase.id)).toBe(false);
      ids.add(testCase.id);
      expect(testCase.prompt.trim().length).toBeGreaterThan(2);
      expect(testCase.description.trim().length).toBeGreaterThan(5);

      for (const tool of testCase.expectedTools ?? []) {
        expect(validToolNames.has(tool)).toBe(true);
        coveredTools.add(tool);
      }
      for (const tool of testCase.forbiddenTools ?? []) {
        expect(validToolNames.has(tool)).toBe(true);
      }
    }

    expect(coveredTools.has(CHAT_TOOL_NAMES.QUERY_CATALOG)).toBe(true);
    expect(coveredTools.has(CHAT_TOOL_NAMES.SEARCH_STORE_HELP)).toBe(true);
    expect(
      coveredTools.has(CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS),
    ).toBe(true);
    expect(coveredTools.has(CHAT_TOOL_NAMES.GET_MY_ORDERS)).toBe(true);
    expect(coveredTools.has(CHAT_TOOL_NAMES.GET_MY_CART)).toBe(true);
  });

  it("validates exact stockQuantity and releaseDate grounding in responses", () => {
    const stockCase = RAG_EVAL_CASES.find(
      (c) => c.id === "catalog-exact-stock-quantity",
    )!;
    const stockPass = evaluateRagCase(stockCase, {
      response: "Temos **11 unidades** em estoque do vinil **Blonde** do Frank Ocean.",
      products: [blondeProduct],
      sources: [],
      summary: makeSummary({
        products: 1,
        tools: [
          {
            round: 0,
            name: CHAT_TOOL_NAMES.QUERY_CATALOG,
            args: { query: "Blonde Frank Ocean" },
            status: "ok",
            resultCount: 1,
            productsCount: 1,
            sourcesCount: 0,
            embedMs: 0,
            retrievalMs: 10,
            cached: false,
          },
        ],
      }),
    });
    expect(stockPass.passed).toBe(true);

    const stockFail = evaluateRagCase(stockCase, {
      response: "Sim, o **Blonde** está disponível em estoque!",
      products: [blondeProduct],
      sources: [],
      summary: makeSummary({
        products: 1,
        tools: [
          {
            round: 0,
            name: CHAT_TOOL_NAMES.QUERY_CATALOG,
            args: { query: "Blonde Frank Ocean" },
            status: "ok",
            resultCount: 1,
            productsCount: 1,
            sourcesCount: 0,
            embedMs: 0,
            retrievalMs: 10,
            cached: false,
          },
        ],
      }),
    });
    expect(stockFail.passed).toBe(false);
    expect(stockFail.failures[0]).toContain("stockQuantity (11)");

    const releaseCase = RAG_EVAL_CASES.find(
      (c) => c.id === "catalog-newest-releases",
    )!;
    const releasePass = evaluateRagCase(releaseCase, {
      response:
        "O lançamento mais recente é **Nine Inch Noize** (lançado em abril de 2026).",
      products: [newestReleaseProduct],
      sources: [],
      summary: makeSummary({
        products: 1,
        tools: [
          {
            round: 0,
            name: CHAT_TOOL_NAMES.QUERY_CATALOG,
            args: { sortBy: "release_desc" },
            status: "ok",
            resultCount: 1,
            productsCount: 1,
            sourcesCount: 0,
            embedMs: 0,
            retrievalMs: 10,
            cached: false,
          },
        ],
      }),
    });
    expect(releasePass.passed).toBe(true);
  });

  it("flags forbidden tools, fake card links, and failed tool executions", () => {
    const pixCase = RAG_EVAL_CASES.find((c) => c.id === "help-pix-discount")!;
    const badOutcome = evaluateRagCase(pixCase, {
      response: "No PIX tem 5% de desconto! Veja [Card 1](#).",
      products: [],
      sources: [],
      summary: makeSummary({
        toolCalls: 2,
        failedToolCalls: 1,
        tools: [
          {
            round: 0,
            name: CHAT_TOOL_NAMES.QUERY_CATALOG,
            args: { query: "PIX" },
            status: "ok",
            resultCount: 0,
            productsCount: 0,
            sourcesCount: 0,
            embedMs: 0,
            retrievalMs: 5,
            cached: false,
          },
          {
            round: 0,
            name: CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
            args: { query: "PIX" },
            status: "error",
            resultCount: 0,
            productsCount: 0,
            sourcesCount: 0,
            embedMs: 0,
            retrievalMs: 5,
            cached: false,
            error: "DB down",
          },
        ],
      }),
    });

    expect(badOutcome.passed).toBe(false);
    expect(badOutcome.toolRoutingPassed).toBe(false);
    expect(badOutcome.failures.some((f) => f.includes("fake card"))).toBe(true);
    expect(badOutcome.failures.some((f) => f.includes("forbidden tool"))).toBe(
      true,
    );
    expect(badOutcome.failures.some((f) => f.includes("DB down"))).toBe(true);
  });

  it("summarizes eval report metrics and category breakdowns", () => {
    const greetingCase = RAG_EVAL_CASES.find((c) => c.id === "greeting-simple")!;
    const pixCase = RAG_EVAL_CASES.find((c) => c.id === "help-pix-discount")!;

    const passOutcome = evaluateRagCase(greetingCase, {
      response: "Olá! Tudo bem por aqui na Spinova, como posso ajudar?",
      products: [],
      sources: [],
      summary: makeSummary({
        rounds: 1,
        toolCalls: 0,
        ttftMs: 200,
        totalMs: 600,
      }),
    });
    const failOutcome = evaluateRagCase(pixCase, {
      response: "Não sei dizer.",
      products: [],
      sources: [],
      summary: makeSummary({
        rounds: 1,
        toolCalls: 0,
        ttftMs: 400,
        totalMs: 1400,
      }),
    });

    const report = summarizeEvalReport("qwen2.5:7b", "nomic-embed-text", [
      passOutcome,
      failOutcome,
    ]);

    expect(report.totalCases).toBe(2);
    expect(report.passedCases).toBe(1);
    expect(report.failedCases).toBe(1);
    expect(report.passRate).toBe(0.5);
    expect(report.toolRoutingAccuracy).toBe(0.5);
    expect(report.avgTtftMs).toBe(300);
    expect(report.avgTotalMs).toBe(1000);
    expect(report.p95TotalMs).toBe(1400);
    expect(report.byCategory).toEqual({
      greeting: { passed: 1, total: 1 },
      store_help: { passed: 0, total: 1 },
    });
  });
});
