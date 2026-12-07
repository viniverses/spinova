import { db, knowledgeChunks } from "@spinova/database";
import {
  and,
  asc,
  cosineDistance,
  desc,
  eq,
  lt,
  sql,
} from "@spinova/database/query";

import { RepositoryError } from "../../../../database/errors/repository.ts";
import type {
  HybridKnowledgeSearchInput,
  KnowledgeRetrieverPort,
} from "../../application/chat.ports.ts";
import type {
  KnowledgeSourceType,
  RetrievedKnowledgeChunk,
} from "../../domain/chat.types.ts";

const ftsDocument = sql`(setweight(to_tsvector('portuguese', coalesce(${knowledgeChunks.title}, '')), 'A') || setweight(to_tsvector('portuguese', coalesce(${knowledgeChunks.content}, '')), 'B'))`;

const applySourceCap = (
  chunks: RetrievedKnowledgeChunk[],
  limit: number,
  maxPerSource?: number,
): RetrievedKnowledgeChunk[] => {
  const results: RetrievedKnowledgeChunk[] = [];
  const counts = new Map<string, number>();

  for (const chunk of chunks) {
    if (results.length >= limit) break;
    if (maxPerSource && maxPerSource > 0) {
      const key = chunk.metadata.helpTopicId ?? chunk.sourceId;
      const count = counts.get(key) ?? 0;
      if (count >= maxPerSource) continue;
      counts.set(key, count + 1);
    }
    results.push(chunk);
  }

  return results;
};

export class DrizzleKnowledgeRetriever implements KnowledgeRetrieverPort {
  private async searchSimilar(
    embedding: number[],
    options: {
      sourceType: KnowledgeSourceType;
      limit: number;
      minSimilarity?: number;
      maxPerSource?: number;
    },
  ): Promise<RetrievedKnowledgeChunk[]> {
    if (options.limit <= 0 || embedding.length === 0) return [];

    try {
      const distance = cosineDistance(knowledgeChunks.embedding, embedding);
      const conditions = [
        eq(knowledgeChunks.sourceType, options.sourceType),
        ...(options.minSimilarity !== undefined
          ? [lt(distance, 1 - options.minSimilarity)]
          : []),
      ];

      const rows = await db
        .select({
          id: knowledgeChunks.id,
          sourceType: knowledgeChunks.sourceType,
          sourceId: knowledgeChunks.sourceId,
          title: knowledgeChunks.title,
          content: knowledgeChunks.content,
          metadata: knowledgeChunks.metadata,
          distance,
        })
        .from(knowledgeChunks)
        .where(and(...conditions))
        .orderBy(asc(distance))
        .limit(options.maxPerSource ? options.limit * 3 : options.limit);

      const mapped: RetrievedKnowledgeChunk[] = rows.map((row) => ({
        id: row.id,
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        title: row.title,
        content: row.content,
        metadata: row.metadata,
        similarity: Math.max(0, Math.min(1, 1 - Number(row.distance))),
      }));

      return applySourceCap(mapped, options.limit, options.maxPerSource);
    } catch (error) {
      throw new RepositoryError("searchSimilar", "knowledge_chunks", error);
    }
  }

  async searchHybrid(
    input: HybridKnowledgeSearchInput,
  ): Promise<RetrievedKnowledgeChunk[]> {
    if (input.limit <= 0) return [];

    const query = input.query.trim();
    const embedding = input.queryEmbedding ?? [];
    if (!query && embedding.length === 0) return [];

    try {
      const poolLimit = Math.max(input.limit * 3, 12);

      const [vectorChunks, ftsRows] = await Promise.all([
        embedding.length > 0
          ? this.searchSimilar(embedding, {
              sourceType: input.sourceType,
              limit: poolLimit,
              minSimilarity: input.minSimilarity,
            })
          : Promise.resolve([]),
        query
          ? (() => {
              const tsQuery = sql`websearch_to_tsquery('portuguese', ${query})`;
              const rank = sql<number>`ts_rank_cd(${ftsDocument}, ${tsQuery})`;
              return db
                .select({
                  id: knowledgeChunks.id,
                  sourceType: knowledgeChunks.sourceType,
                  sourceId: knowledgeChunks.sourceId,
                  title: knowledgeChunks.title,
                  content: knowledgeChunks.content,
                  metadata: knowledgeChunks.metadata,
                  rank,
                })
                .from(knowledgeChunks)
                .where(
                  and(
                    eq(knowledgeChunks.sourceType, input.sourceType),
                    sql`${ftsDocument} @@ ${tsQuery}`,
                  ),
                )
                .orderBy(desc(rank))
                .limit(poolLimit);
            })()
          : Promise.resolve([]),
      ]);

      const scores = new Map<string, number>();
      const byId = new Map<string, RetrievedKnowledgeChunk>();

      vectorChunks.forEach((chunk, idx) => {
        scores.set(chunk.id, (scores.get(chunk.id) ?? 0) + 1 / (60 + idx + 1));
        byId.set(chunk.id, chunk);
      });

      ftsRows.forEach((row, idx) => {
        scores.set(row.id, (scores.get(row.id) ?? 0) + 1 / (60 + idx + 1));
        if (!byId.has(row.id)) {
          const score = Math.max(0, Number(row.rank));
          byId.set(row.id, {
            id: row.id,
            sourceType: row.sourceType,
            sourceId: row.sourceId,
            title: row.title,
            content: row.content,
            metadata: row.metadata,
            similarity: score / (1 + score),
          });
        }
      });

      const merged = [...scores.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => byId.get(id)!);

      return applySourceCap(merged, input.limit, input.maxPerSource);
    } catch (error) {
      throw new RepositoryError("searchHybrid", "knowledge_chunks", error);
    }
  }
}
