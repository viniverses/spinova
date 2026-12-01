import { sql } from "drizzle-orm";
import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

export type KnowledgeSourceType = "help_topic" | "product";

export interface KnowledgeChunkMetadata {
  domain?: string;
  helpTopicId?: string;
  productId?: string;
}

export const KNOWLEDGE_EMBEDDING_DIMENSIONS = 768;

export const knowledgeChunks = pgTable(
  "knowledge_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceType: text("source_type").$type<KnowledgeSourceType>().notNull(),
    sourceId: text("source_id").notNull(),
    chunkKey: text("chunk_key").notNull().unique(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    metadata: jsonb("metadata").$type<KnowledgeChunkMetadata>().notNull(),
    embedding: vector("embedding", {
      dimensions: KNOWLEDGE_EMBEDDING_DIMENSIONS,
    }).notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("knowledge_chunks_embedding_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
    index("knowledge_chunks_help_embedding_idx")
      .using("hnsw", table.embedding.op("vector_cosine_ops"))
      .where(sql`${table.sourceType} = 'help_topic'`),
    index("knowledge_chunks_product_embedding_idx")
      .using("hnsw", table.embedding.op("vector_cosine_ops"))
      .where(sql`${table.sourceType} = 'product'`),
    index("knowledge_chunks_source_idx").on(table.sourceType, table.sourceId),
  ],
);
