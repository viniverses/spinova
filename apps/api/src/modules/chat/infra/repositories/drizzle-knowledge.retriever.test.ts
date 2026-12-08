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
    db: {
      select: vi.fn(),
    },
  };
});

const makeChunk = (
  id: string,
  topicId: string,
  similarity = 0.8,
): RetrievedKnowledgeChunk => ({
  id,
  sourceType: "help_topic",
  sourceId: topicId,
  title: `${topicId} — ${id}`,
  content: `Conteúdo ${id}`,
  metadata: { domain: "Base Spinova", helpTopicId: topicId },
  similarity,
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

  it("fuses vector and FTS rankings with RRF and enforces maxPerSource cap", () => {
    const a1 = makeChunk("a1", "delivery", 0.9);
    const a2 = makeChunk("a2", "delivery", 0.85);
    const a3 = makeChunk("a3", "delivery", 0.82);
    const b1 = makeChunk("b1", "returns", 0.78);

    const fused = fuseHybridChunks({
      vectorChunks: [a1, a2, a3, b1],
      ftsChunks: [b1, a2],
      limit: 3,
      maxPerSource: 2,
    });

    // a2 and b1 appear in both rankings -> highest RRF scores; a3 is capped because delivery already has 2
    expect(fused.map((c) => c.id)).toEqual(["a2", "b1", "a1"]);
    expect(applySourceCap([a1, a2, a3, b1], 4, 1).map((c) => c.id)).toEqual([
      "a1",
      "b1",
    ]);
  });

  it("skips vector search on embedding dimension mismatch and still returns FTS chunks", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      vi.mocked(db.select).mockReturnValueOnce(
        mockSelectChain([
          {
            id: "fts-1",
            sourceType: "help_topic",
            sourceId: "delivery",
            title: "Envios — SEDEX",
            content: "Enviamos via SEDEX e PAC.",
            metadata: { domain: "Base Spinova", helpTopicId: "delivery" },
            rank: 0.4,
          },
        ]) as never,
      );

      const retriever = new DrizzleKnowledgeRetriever(768);
      const chunks = await retriever.searchHybrid({
        query: "SEDEX",
        queryEmbedding: [0.1, 0.2, 0.3],
        sourceType: "help_topic",
        limit: 5,
      });

      expect(chunks).toHaveLength(1);
      expect(chunks[0]?.id).toBe("fts-1");
      expect(db.select).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("expected 768, received 3"),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("degrades gracefully to FTS when vector DB query throws", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      vi.mocked(db.select)
        .mockReturnValueOnce(
          mockSelectChain(Promise.reject(new Error("pgvector error"))) as never,
        )
        .mockReturnValueOnce(
          mockSelectChain([
            {
              id: "fts-fallback",
              sourceType: "help_topic",
              sourceId: "returns",
              title: "Trocas — Garantia",
              content: "Troca garantida em 30 dias.",
              metadata: { domain: "Base Spinova", helpTopicId: "returns" },
              rank: 0.6,
            },
          ]) as never,
        );

      const retriever = new DrizzleKnowledgeRetriever(3);
      const chunks = await retriever.searchHybrid({
        query: "troca",
        queryEmbedding: [0.1, 0.2, 0.3],
        sourceType: "help_topic",
        limit: 5,
      });

      expect(chunks.map((c) => c.id)).toEqual(["fts-fallback"]);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("degrading to FTS"),
        expect.any(Error),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("falls back to relaxed OR FTS query when strict websearch_to_tsquery returns no rows", async () => {
    vi.mocked(db.select)
      // Strict websearch_to_tsquery returns empty
      .mockReturnValueOnce(mockSelectChain([]) as never)
      // Relaxed OR tsquery returns match
      .mockReturnValueOnce(
        mockSelectChain([
          {
            id: "fts-or-1",
            sourceType: "help_topic",
            sourceId: "delivery",
            title: "Envios — Embalagem Mailing Armor",
            content: "Caixa reforçada para proteger vinis no transporte.",
            metadata: { domain: "Base Spinova", helpTopicId: "delivery" },
            rank: 0.25,
          },
        ]) as never,
      );

    const retriever = new DrizzleKnowledgeRetriever(3);
    const chunks = await retriever.searchHybrid({
      query: "prazo entrega sedex pac embalagem blindada inexistente",
      queryEmbedding: [],
      sourceType: "help_topic",
      limit: 5,
    });

    expect(db.select).toHaveBeenCalledTimes(2);
    expect(chunks.map((c) => c.id)).toEqual(["fts-or-1"]);
  });

  it("throws RepositoryError when both vector and FTS branches fail", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      vi.mocked(db.select)
        .mockReturnValueOnce(
          mockSelectChain(Promise.reject(new Error("vector down"))) as never,
        )
        .mockReturnValueOnce(
          mockSelectChain(Promise.reject(new Error("fts down"))) as never,
        );

      const retriever = new DrizzleKnowledgeRetriever(3);
      await expect(
        retriever.searchHybrid({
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
