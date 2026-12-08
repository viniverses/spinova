import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@spinova/database";
import { RepositoryError } from "../../../../database/errors/repository.ts";
import type { RetrievedKnowledgeChunk } from "../../domain/chat.types.ts";
import {
  DrizzleKnowledgeRetriever,
  applySourceCap,
  fuseHybridChunks,
} from "./drizzle-knowledge.retriever.ts";

vi.mock("@spinova/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@spinova/database")>();
  return {
    ...actual,
    db: { select: vi.fn() },
  };
});

const makeChunk = (id: string, topicId: string): RetrievedKnowledgeChunk => ({
  id,
  sourceType: "help_topic",
  sourceId: topicId,
  title: `${topicId} — ${id}`,
  content: `Conteúdo ${id}`,
  metadata: { domain: "Base Spinova", helpTopicId: topicId },
  similarity: 0.8,
});

const mockSelectChain = (result: Promise<unknown[]> | unknown[]) => ({
  from: vi.fn().mockReturnThis(),
  where: vi.fn().mockReturnThis(),
  orderBy: vi.fn().mockReturnThis(),
  limit: vi.fn().mockImplementation(() => Promise.resolve(result)),
});

describe("DrizzleKnowledgeRetriever", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fuses vector and FTS rankings with RRF and enforces maxPerSource", () => {
    const a1 = makeChunk("a1", "delivery");
    const a2 = makeChunk("a2", "delivery");
    const a3 = makeChunk("a3", "delivery");
    const b1 = makeChunk("b1", "returns");

    const fused = fuseHybridChunks({
      vectorChunks: [a1, a2, a3, b1],
      ftsChunks: [b1, a2],
      limit: 3,
      maxPerSource: 2,
    });

    expect(fused.map((c) => c.id)).toEqual(["a2", "b1", "a1"]);
    expect(applySourceCap([a1, a2, a3, b1], 4, 1).map((c) => c.id)).toEqual([
      "a1",
      "b1",
    ]);
  });

  it("degrades to FTS on dimension mismatch or vector DB failure, and throws if both fail", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      vi.mocked(db.select).mockReturnValueOnce(
        mockSelectChain([
          {
            id: "fts-1",
            sourceType: "help_topic",
            sourceId: "delivery",
            title: "Envios — SEDEX",
            content: "SEDEX e PAC.",
            metadata: { domain: "Base Spinova", helpTopicId: "delivery" },
            rank: 0.5,
          },
        ]) as never,
      );

      const retriever = new DrizzleKnowledgeRetriever(768);
      const dimFallback = await retriever.searchHybrid({
        query: "SEDEX",
        queryEmbedding: [0.1, 0.2],
        sourceType: "help_topic",
        limit: 5,
      });
      expect(dimFallback.map((c) => c.id)).toEqual(["fts-1"]);

      vi.mocked(db.select)
        .mockReturnValueOnce(
          mockSelectChain(Promise.reject(new Error("pgvector error"))) as never,
        )
        .mockReturnValueOnce(
          mockSelectChain([
            {
              id: "fts-2",
              sourceType: "help_topic",
              sourceId: "returns",
              title: "Trocas",
              content: "30 dias.",
              metadata: { domain: "Base Spinova", helpTopicId: "returns" },
              rank: 0.4,
            },
          ]) as never,
        );

      const errFallback = await new DrizzleKnowledgeRetriever(3).searchHybrid({
        query: "troca",
        queryEmbedding: [0.1, 0.2, 0.3],
        sourceType: "help_topic",
        limit: 5,
      });
      expect(errFallback.map((c) => c.id)).toEqual(["fts-2"]);

      vi.mocked(db.select)
        .mockReturnValueOnce(
          mockSelectChain(Promise.reject(new Error("vector down"))) as never,
        )
        .mockReturnValueOnce(
          mockSelectChain(Promise.reject(new Error("fts down"))) as never,
        );

      await expect(
        new DrizzleKnowledgeRetriever(3).searchHybrid({
          query: "frete",
          queryEmbedding: [0.1, 0.2, 0.3],
          sourceType: "help_topic",
          limit: 5,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
