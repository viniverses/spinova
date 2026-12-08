import {
  KNOWLEDGE_EMBEDDING_DIMENSIONS,
  db,
  knowledgeChunks,
} from "@spinova/database";
import {
  and,
  asc,
  cosineDistance,
  desc,
  eq,
  gt,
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

const RRF_K = 60;
const RELAXED_FTS_MIN_RANK = 0.01;

const ftsDocument = sql`(setweight(to_tsvector('portuguese', coalesce(${knowledgeChunks.title}, '')), 'A') || setweight(to_tsvector('portuguese', coalesce(${knowledgeChunks.content}, '')), 'B'))`;

export const applySourceCap = (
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

export const fuseHybridChunks = (input: {
  vectorChunks: RetrievedKnowledgeChunk[];
  ftsChunks: RetrievedKnowledgeChunk[];
  limit: number;
  maxPerSource?: number;
}): RetrievedKnowledgeChunk[] => {
  const scores = new Map<string, number>();
  const byId = new Map<string, RetrievedKnowledgeChunk>();

  input.vectorChunks.forEach((chunk, idx) => {
    scores.set(chunk.id, (scores.get(chunk.id) ?? 0) + 1 / (RRF_K + idx + 1));
    byId.set(chunk.id, chunk);
  });

  input.ftsChunks.forEach((chunk, idx) => {
    scores.set(chunk.id, (scores.get(chunk.id) ?? 0) + 1 / (RRF_K + idx + 1));
    if (!byId.has(chunk.id)) {
      byId.set(chunk.id, chunk);
    }
  });

  const merged = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => byId.get(id)!);

  return applySourceCap(merged, input.limit, input.maxPerSource);
};

interface FtsRow {
  id: string;
  sourceType: KnowledgeSourceType;
  sourceId: string;
  title: string;
  content: string;
  metadata: RetrievedKnowledgeChunk["metadata"];
  rank: number;
}

const mapFtsRow = (row: FtsRow): RetrievedKnowledgeChunk => {
  const score = Math.max(0, Number(row.rank));
  return {
    id: row.id,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    title: row.title,
    content: row.content,
    metadata: row.metadata,
    similarity: score / (1 + score),
  };
};

export class DrizzleKnowledgeRetriever implements KnowledgeRetrieverPort {
  constructor(
    private readonly expectedEmbeddingDimensions = KNOWLEDGE_EMBEDDING_DIMENSIONS,
  ) {}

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
    if (embedding.length !== this.expectedEmbeddingDimensions) {
      console.warn(
        `[chat] Embedding dimension mismatch in knowledge retrieval: expected ${this.expectedEmbeddingDimensions}, received ${embedding.length}. Falling back to FTS.`,
      );
      return [];
    }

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

  private async searchFts(
    query: string,
    sourceType: KnowledgeSourceType,
    poolLimit: number,
  ): Promise<RetrievedKnowledgeChunk[]> {
    const strictTsQuery = sql`websearch_to_tsquery('portuguese', ${query})`;
    const strictRank = sql<number>`ts_rank_cd(${ftsDocument}, ${strictTsQuery})`;

    const strictRows = await db
      .select({
        id: knowledgeChunks.id,
        sourceType: knowledgeChunks.sourceType,
        sourceId: knowledgeChunks.sourceId,
        title: knowledgeChunks.title,
        content: knowledgeChunks.content,
        metadata: knowledgeChunks.metadata,
        rank: strictRank,
      })
      .from(knowledgeChunks)
      .where(
        and(
          eq(knowledgeChunks.sourceType, sourceType),
          sql`${ftsDocument} @@ ${strictTsQuery}`,
        ),
      )
      .orderBy(desc(strictRank))
      .limit(poolLimit);

    if (strictRows.length > 0) {
      return strictRows.map(mapFtsRow);
    }

    // Fallback: relax AND terms from plainto_tsquery into OR so verbose LLM queries still hit help docs.
    const relaxedTsQuery = sql`NULLIF(replace(plainto_tsquery('portuguese', ${query})::text, ' & ', ' | '), '')::tsquery`;
    const relaxedRank = sql<number>`ts_rank_cd(${ftsDocument}, ${relaxedTsQuery})`;

    const relaxedRows = await db
      .select({
        id: knowledgeChunks.id,
        sourceType: knowledgeChunks.sourceType,
        sourceId: knowledgeChunks.sourceId,
        title: knowledgeChunks.title,
        content: knowledgeChunks.content,
        metadata: knowledgeChunks.metadata,
        rank: relaxedRank,
      })
      .from(knowledgeChunks)
      .where(
        and(
          eq(knowledgeChunks.sourceType, sourceType),
          sql`${relaxedTsQuery} IS NOT NULL`,
          sql`${ftsDocument} @@ ${relaxedTsQuery}`,
          gt(relaxedRank, RELAXED_FTS_MIN_RANK),
        ),
      )
      .orderBy(desc(relaxedRank))
      .limit(poolLimit);

    return relaxedRows.map(mapFtsRow);
  }

  async searchHybrid(
    input: HybridKnowledgeSearchInput,
  ): Promise<RetrievedKnowledgeChunk[]> {
    if (input.limit <= 0) return [];

    const query = input.query.trim();
    const embedding = input.queryEmbedding ?? [];
    const canRunVector = embedding.length > 0;
    const canRunFts = query.length > 0;
    if (!canRunVector && !canRunFts) return [];

    const poolLimit = Math.max(input.limit * 3, 12);

    const [vectorResult, ftsResult] = await Promise.allSettled([
      canRunVector
        ? this.searchSimilar(embedding, {
            sourceType: input.sourceType,
            limit: poolLimit,
            minSimilarity: input.minSimilarity,
          })
        : Promise.resolve<RetrievedKnowledgeChunk[]>([]),
      canRunFts
        ? this.searchFts(query, input.sourceType, poolLimit)
        : Promise.resolve<RetrievedKnowledgeChunk[]>([]),
    ]);

    const vectorFailed = canRunVector && vectorResult.status === "rejected";
    const ftsFailed = canRunFts && ftsResult.status === "rejected";

    if (vectorFailed) {
      console.warn(
        "[chat] Vector knowledge search failed; degrading to FTS",
        vectorResult.reason,
      );
    }
    if (ftsFailed) {
      console.warn(
        "[chat] FTS knowledge search failed; degrading to vector search",
        ftsResult.reason,
      );
    }

    if (
      (vectorFailed && (!canRunFts || ftsFailed)) ||
      (ftsFailed && (!canRunVector || vectorFailed))
    ) {
      const rootCause =
        vectorResult.status === "rejected"
          ? vectorResult.reason
          : ftsResult.status === "rejected"
            ? ftsResult.reason
            : undefined;
      throw new RepositoryError("searchHybrid", "knowledge_chunks", rootCause);
    }

    const vectorChunks =
      vectorResult.status === "fulfilled" ? vectorResult.value : [];
    const ftsChunks = ftsResult.status === "fulfilled" ? ftsResult.value : [];

    return fuseHybridChunks({
      vectorChunks,
      ftsChunks,
      limit: input.limit,
      maxPerSource: input.maxPerSource,
    });
  }
}
