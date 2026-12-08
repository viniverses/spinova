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

  for (const list of [input.vectorChunks, input.ftsChunks]) {
    list.forEach((chunk, idx) => {
      scores.set(chunk.id, (scores.get(chunk.id) ?? 0) + 1 / (RRF_K + idx + 1));
      if (!byId.has(chunk.id)) byId.set(chunk.id, chunk);
    });
  }

  const merged = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => byId.get(id)!);

  return applySourceCap(merged, input.limit, input.maxPerSource);
};

export class DrizzleKnowledgeRetriever implements KnowledgeRetrieverPort {
  constructor(
    private readonly expectedEmbeddingDimensions = KNOWLEDGE_EMBEDDING_DIMENSIONS,
  ) {}

  private async searchVector(
    embedding: number[],
    sourceType: KnowledgeSourceType,
    limit: number,
    minSimilarity?: number,
  ): Promise<RetrievedKnowledgeChunk[]> {
    if (embedding.length === 0) return [];
    if (embedding.length !== this.expectedEmbeddingDimensions) {
      console.warn(
        `[chat] Embedding dimension mismatch: expected ${this.expectedEmbeddingDimensions}, received ${embedding.length}.`,
      );
      return [];
    }

    const distance = cosineDistance(knowledgeChunks.embedding, embedding);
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
      .where(
        and(
          eq(knowledgeChunks.sourceType, sourceType),
          ...(minSimilarity !== undefined
            ? [lt(distance, 1 - minSimilarity)]
            : []),
        ),
      )
      .orderBy(asc(distance))
      .limit(limit);

    return rows.map((row) => ({
      id: row.id,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      title: row.title,
      content: row.content,
      metadata: row.metadata,
      similarity: Math.max(0, Math.min(1, 1 - Number(row.distance))),
    }));
  }

  private async searchFts(
    query: string,
    sourceType: KnowledgeSourceType,
    limit: number,
  ): Promise<RetrievedKnowledgeChunk[]> {
    const tsQuery = sql`websearch_to_tsquery('portuguese', ${query})`;
    const rank = sql<number>`ts_rank_cd(${ftsDocument}, ${tsQuery})`;

    const rows = await db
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
          eq(knowledgeChunks.sourceType, sourceType),
          sql`${ftsDocument} @@ ${tsQuery}`,
        ),
      )
      .orderBy(desc(rank))
      .limit(limit);

    return rows.map((row) => {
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
    });
  }

  async searchHybrid(
    input: HybridKnowledgeSearchInput,
  ): Promise<RetrievedKnowledgeChunk[]> {
    if (input.limit <= 0) return [];

    const query = input.query.trim();
    const embedding = input.queryEmbedding ?? [];
    if (!query && embedding.length === 0) return [];

    const poolLimit = Math.max(input.limit * 3, 12);
    const [vectorRes, ftsRes] = await Promise.allSettled([
      embedding.length > 0
        ? this.searchVector(
            embedding,
            input.sourceType,
            poolLimit,
            input.minSimilarity,
          )
        : Promise.resolve<RetrievedKnowledgeChunk[]>([]),
      query
        ? this.searchFts(query, input.sourceType, poolLimit)
        : Promise.resolve<RetrievedKnowledgeChunk[]>([]),
    ]);

    const vectorFailed = embedding.length > 0 && vectorRes.status === "rejected";
    const ftsFailed = query.length > 0 && ftsRes.status === "rejected";

    if (vectorFailed) {
      console.warn("[chat] Vector search failed; falling back to FTS", vectorRes.reason);
    }
    if (ftsFailed) {
      console.warn("[chat] FTS search failed; falling back to vector", ftsRes.reason);
    }

    if (
      (vectorFailed && (!query || ftsFailed)) ||
      (ftsFailed && (embedding.length === 0 || vectorFailed))
    ) {
      throw new RepositoryError(
        "searchHybrid",
        "knowledge_chunks",
        vectorRes.status === "rejected" ? vectorRes.reason : ftsRes.status === "rejected" ? ftsRes.reason : undefined,
      );
    }

    return fuseHybridChunks({
      vectorChunks: vectorRes.status === "fulfilled" ? vectorRes.value : [],
      ftsChunks: ftsRes.status === "fulfilled" ? ftsRes.value : [],
      limit: input.limit,
      maxPerSource: input.maxPerSource,
    });
  }
}
