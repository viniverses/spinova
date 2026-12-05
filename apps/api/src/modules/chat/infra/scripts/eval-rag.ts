import { writeFile } from "node:fs/promises";

import { createOllamaClient } from "@spinova/ai";
import { db, knowledgeChunks, products } from "@spinova/database";
import { count } from "@spinova/database/query";
import { env } from "@spinova/env/server";

import type { ChatUserContextPort } from "../../application/chat.ports.ts";
import {
  StreamChatMessageUseCase,
  type ChatStreamSummary,
} from "../../application/use-cases/stream-chat-message.use-case.ts";
import type {
  ChatRecommendedProduct,
  ChatSource,
  ChatUserContext,
} from "../../domain/chat.types.ts";
import { SpinovaAiAdapter } from "../ai/spinova-ai.adapter.ts";
import { DrizzleChatCatalogReader } from "../readers/drizzle-chat-catalog.reader.ts";
import { DrizzleChatUserContextReader } from "../readers/drizzle-chat-user-context.reader.ts";
import { DrizzleKnowledgeRetriever } from "../repositories/drizzle-knowledge.retriever.ts";
import {
  RAG_EVAL_CASES,
  evaluateRagCase,
  summarizeEvalReport,
  type RagEvalCase,
  type RagEvalCaseOutcome,
} from "./eval-rag.suite.ts";

interface CliOptions {
  model: string;
  embedModel: string;
  filter?: string;
  userId?: string;
  json: boolean;
  outputPath?: string;
}

const parseCliArgs = (argv: string[]): CliOptions => {
  const options: CliOptions = {
    model: env.OLLAMA_MODEL,
    embedModel: env.OLLAMA_EMBED_MODEL,
    json: false,
  };

  for (const arg of argv) {
    if (arg === "--json") {
      options.json = true;
    } else if (arg.startsWith("--model=")) {
      options.model = arg.slice("--model=".length).trim();
    } else if (arg.startsWith("--embed-model=")) {
      options.embedModel = arg.slice("--embed-model=".length).trim();
    } else if (arg.startsWith("--filter=")) {
      options.filter = arg.slice("--filter=".length).trim().toLowerCase();
    } else if (arg.startsWith("--case=")) {
      options.filter = arg.slice("--case=".length).trim().toLowerCase();
    } else if (arg.startsWith("--user-id=")) {
      options.userId = arg.slice("--user-id=".length).trim();
    } else if (arg.startsWith("--output=")) {
      options.outputPath = arg.slice("--output=".length).trim();
    }
  }

  return options;
};

const createEvalFixtureUserContext = async (
  catalog: DrizzleChatCatalogReader,
): Promise<ChatUserContextPort> => {
  const sampleProducts = await catalog.findByFilters({
    filter: { sortBy: "price_desc" },
    limit: 3,
  });

  const first = sampleProducts[0];
  const second = sampleProducts[1] ?? first;
  const third = sampleProducts[2] ?? second;

  const context: ChatUserContext = {
    recentOrders: first
      ? [
          {
            id: "12345678-aaaa-bbbb-cccc-1234567890ab",
            status: "shipped",
            total: first.price,
            createdAt: "2026-11-20T12:00:00.000Z",
            items: [
              {
                productId: first.id,
                title: first.title,
                artistName: first.artist.name,
                genre: first.genre,
                quantity: 1,
              },
            ],
          },
        ]
      : [],
    purchasedProductIds: first ? [first.id] : [],
    purchasedArtists: first ? [first.artist.name] : [],
    preferredGenres: first?.genre ? [first.genre] : [],
    wishlist: second
      ? [
          {
            productId: second.id,
            title: second.title,
            artistName: second.artist.name,
            genre: second.genre,
          },
        ]
      : [],
    cart: third
      ? [
          {
            productId: third.id,
            title: third.title,
            artistName: third.artist.name,
            genre: third.genre,
            quantity: 1,
            price: third.price,
          },
        ]
      : [],
  };

  return {
    getUserContext: async () => context,
    getOrders: async () => ({
      recentOrders: context.recentOrders,
      purchasedProductIds: context.purchasedProductIds,
      purchasedArtists: context.purchasedArtists,
      preferredGenres: context.preferredGenres,
    }),
    getWishlist: async () => context.wishlist,
    getCart: async () => context.cart ?? [],
  };
};

const verifyOllamaReachable = async (
  baseUrl: string,
  model: string,
): Promise<void> => {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${cleanBase}/api/tags`, {
      signal: AbortSignal.timeout(5_000),
    });
  } catch (error) {
    throw new Error(
      `Cannot connect to Ollama at ${cleanBase}. Start it with "pnpm ollama:up" first. (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  if (!response.ok) {
    throw new Error(`Ollama /api/tags returned HTTP ${response.status}.`);
  }

  const payload = (await response.json()) as {
    models?: Array<{ name?: string }>;
  };
  const availableModels = (payload.models ?? [])
    .map((m) => m.name)
    .filter((name): name is string => Boolean(name));

  const hasModel = availableModels.some(
    (name) => name === model || name.startsWith(`${model}:`),
  );
  if (!hasModel) {
    console.warn(
      `[rag:eval] Warning: model "${model}" not listed in Ollama /api/tags (installed: ${availableModels.join(", ") || "none"}).`,
    );
  }
};

const runCase = async (
  testCase: RagEvalCase,
  userId: string,
  deps: {
    aiAdapter: SpinovaAiAdapter;
    knowledgeRetriever: DrizzleKnowledgeRetriever;
    userContext: ChatUserContextPort;
    catalog: DrizzleChatCatalogReader;
  },
): Promise<RagEvalCaseOutcome> => {
  const startedAt = Date.now();
  let capturedSummary: ChatStreamSummary | undefined;
  let response = "";
  let returnedProducts: ChatRecommendedProduct[] = [];
  let returnedSources: ChatSource[] = [];
  let runtimeError: string | undefined;

  const useCase = new StreamChatMessageUseCase({
    embedding: deps.aiAdapter,
    knowledgeRetriever: deps.knowledgeRetriever,
    userContext: deps.userContext,
    catalog: deps.catalog,
    llmChat: deps.aiAdapter,
    onStreamComplete: (summary) => {
      capturedSummary = summary;
    },
  });

  try {
    for await (const event of useCase.execute({
      userId,
      message: testCase.prompt,
      history: testCase.history ?? [],
    })) {
      if (event.type === "delta") {
        response += event.content;
      } else if (event.type === "products") {
        returnedProducts = event.products;
      } else if (event.type === "sources") {
        returnedSources = event.sources;
      } else if (event.type === "error") {
        runtimeError = `${event.code}: ${event.message}`;
      }
    }
  } catch (error) {
    runtimeError = error instanceof Error ? error.message : String(error);
  }

  const fallbackSummary: ChatStreamSummary = {
    rounds: 0,
    embedMs: 0,
    retrievalMs: 0,
    ttftMs: null,
    totalMs: Date.now() - startedAt,
    toolCalls: 0,
    emptyToolCalls: 0,
    failedToolCalls: 0,
    tools: [],
    sources: returnedSources.length,
    products: returnedProducts.length,
  };

  return evaluateRagCase(testCase, {
    response,
    products: returnedProducts,
    sources: returnedSources,
    summary: capturedSummary ?? fallbackSummary,
    error: runtimeError,
  });
};

const run = async () => {
  const options = parseCliArgs(process.argv.slice(2));
  const selectedCases = options.filter
    ? RAG_EVAL_CASES.filter(
        (c) =>
          c.id.toLowerCase().includes(options.filter!) ||
          c.category.toLowerCase().includes(options.filter!) ||
          c.prompt.toLowerCase().includes(options.filter!),
      )
    : [...RAG_EVAL_CASES];

  if (selectedCases.length === 0) {
    throw new Error(`No eval cases matched filter "${options.filter}".`);
  }

  await verifyOllamaReachable(env.OLLAMA_BASE_URL, options.model);

  const [[productCountRow], [chunkCountRow]] = await Promise.all([
    db.select({ total: count() }).from(products),
    db.select({ total: count() }).from(knowledgeChunks),
  ]);

  const productCount = Number(productCountRow?.total ?? 0);
  const chunkCount = Number(chunkCountRow?.total ?? 0);

  if (!options.json) {
    console.log(
      `[rag:eval] Model: ${options.model} | Embed: ${options.embedModel} | Cases: ${selectedCases.length}`,
    );
    console.log(
      `[rag:eval] DB readiness: ${productCount} products, ${chunkCount} knowledge chunks`,
    );
    if (productCount === 0) {
      console.warn(
        '[rag:eval] Warning: catalog is empty. Run "pnpm --filter @spinova/database db:seed".',
      );
    }
    if (chunkCount === 0) {
      console.warn(
        '[rag:eval] Warning: knowledge_chunks is empty. Run "pnpm --filter @spinova/api rag:index".',
      );
    }
    console.log("");
  }

  const ollamaClient = createOllamaClient({
    model: options.model,
    embedModel: options.embedModel,
  });
  const aiAdapter = new SpinovaAiAdapter(ollamaClient);
  const knowledgeRetriever = new DrizzleKnowledgeRetriever();
  const catalog = new DrizzleChatCatalogReader();
  const userContext: ChatUserContextPort = options.userId
    ? new DrizzleChatUserContextReader()
    : await createEvalFixtureUserContext(catalog);
  const evalUserId = options.userId ?? "eval-user";

  const outcomes: RagEvalCaseOutcome[] = [];

  for (let i = 0; i < selectedCases.length; i += 1) {
    const testCase = selectedCases[i]!;
    const outcome = await runCase(testCase, evalUserId, {
      aiAdapter,
      knowledgeRetriever,
      userContext,
      catalog,
    });
    outcomes.push(outcome);

    if (!options.json) {
      const icon = outcome.passed ? "PASS" : "FAIL";
      const toolsLabel =
        outcome.toolsCalled.length > 0
          ? outcome.toolsCalled.join(", ")
          : "none";
      console.log(
        `[${icon}] (${i + 1}/${selectedCases.length}) ${outcome.id} | tools=[${toolsLabel}] | ttft=${outcome.ttftMs ?? "-"}ms total=${outcome.totalMs}ms`,
      );
      if (!outcome.passed) {
        for (const failure of outcome.failures) {
          console.log(`       - ${failure}`);
        }
        console.log(`       > "${outcome.responsePreview}"`);
      }
    }
  }

  const report = summarizeEvalReport(
    options.model,
    options.embedModel,
    outcomes,
  );

  if (options.outputPath) {
    await writeFile(options.outputPath, JSON.stringify(report, null, 2), "utf8");
  }

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("\n=== RAG Eval Summary ===");
    console.log(
      `Pass rate:            ${report.passedCases}/${report.totalCases} (${(report.passRate * 100).toFixed(1)}%)`,
    );
    console.log(
      `Tool routing:         ${(report.toolRoutingAccuracy * 100).toFixed(1)}%`,
    );
    console.log(
      `Latency:              avg TTFT=${report.avgTtftMs ?? "-"}ms | avg total=${report.avgTotalMs}ms | p95=${report.p95TotalMs}ms`,
    );
    console.log(
      `Tool calls:           total=${report.totalToolCalls} | empty=${report.totalEmptyToolCalls} | failed=${report.totalFailedToolCalls}`,
    );
    console.log("By category:");
    for (const [category, stats] of Object.entries(report.byCategory)) {
      console.log(`  - ${category}: ${stats.passed}/${stats.total}`);
    }
    if (options.outputPath) {
      console.log(`Saved JSON report to ${options.outputPath}`);
    }
  }

  if (report.failedCases > 0) {
    process.exitCode = 1;
  }
};

run()
  .catch((error) => {
    console.error("[rag:eval] Failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$client.end();
  });
