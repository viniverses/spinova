import { db, knowledgeChunks } from "@spinova/database";
import { and, asc, cosineDistance, eq, lt } from "@spinova/database/query";

import { RepositoryError } from "../../../../database/errors/repository.ts";
import type {
  KnowledgeRetrieverPort,
  KnowledgeSearchOptions,
} from "../../application/chat.ports.ts";
import type { RetrievedKnowledgeChunk } from "../../domain/chat.types.ts";

export class DrizzleKnowledgeRetriever implements KnowledgeRetrieverPort {
  async searchSimilar(
    embedding: number[],
    options: KnowledgeSearchOptions,
  ): Promise<RetrievedKnowledgeChunk[]> {
    try {
      const distance = cosineDistance(knowledgeChunks.embedding, embedding);
      const conditions = [eq(knowledgeChunks.sourceType, options.sourceType)];

      if (options.minSimilarity !== undefined) {
        const maxDistance = 1 - options.minSimilarity;
        conditions.push(lt(distance, maxDistance));
      }

      const maxPerSource =
        options.maxPerSource !== undefined && options.maxPerSource > 0
          ? options.maxPerSource
          : undefined;
      const fetchLimit = maxPerSource
        ? Math.max(options.limit * 3, options.limit)
        : options.limit;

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
        .limit(fetchLimit);

      const results: RetrievedKnowledgeChunk[] = [];
      const countBySource = new Map<string, number>();

      for (const row of rows) {
        if (results.length >= options.limit) break;

        if (maxPerSource !== undefined) {
          const groupKey = row.metadata.helpTopicId ?? row.sourceId;
          const current = countBySource.get(groupKey) ?? 0;
          if (current >= maxPerSource) continue;
          countBySource.set(groupKey, current + 1);
        }

        results.push({
          id: row.id,
          sourceType: row.sourceType,
          sourceId: row.sourceId,
          title: row.title,
          content: row.content,
          metadata: row.metadata,
          similarity: Math.max(0, Math.min(1, 1 - Number(row.distance))),
        });
      }

      return results;
    } catch (error) {
      throw new RepositoryError("searchSimilar", "knowledge_chunks", error);
    }
  }
}
