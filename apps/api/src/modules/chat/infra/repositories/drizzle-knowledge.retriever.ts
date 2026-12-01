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
      const conditions = [];

      if (options.sourceType) {
        conditions.push(eq(knowledgeChunks.sourceType, options.sourceType));
      }

      if (options.minSimilarity !== undefined) {
        const maxDistance = 1 - options.minSimilarity;
        conditions.push(lt(distance, maxDistance));
      }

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
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(asc(distance))
        .limit(options.limit);

      return rows.map((row) => ({
        id: row.id,
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        title: row.title,
        content: row.content,
        metadata: row.metadata,
        similarity: Math.max(0, Math.min(1, 1 - Number(row.distance))),
      }));
    } catch (error) {
      throw new RepositoryError("searchSimilar", "knowledge_chunks", error);
    }
  }
}
