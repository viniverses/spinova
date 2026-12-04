import { sql } from "drizzle-orm";
import {
  check,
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
    contentHash: text("content_hash").notNull().default(""),
    metadata: jsonb("metadata").$type<KnowledgeChunkMetadata>().notNull(),
    embedding: vector("embedding", {
      dimensions: KNOWLEDGE_EMBEDDING_DIMENSIONS,
    }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("knowledge_chunks_help_embedding_idx")
      .using("hnsw", table.embedding.op("vector_cosine_ops"))
      .where(sql`${table.sourceType} = 'help_topic'`),
    index("knowledge_chunks_product_embedding_idx")
      .using("hnsw", table.embedding.op("vector_cosine_ops"))
      .where(sql`${table.sourceType} = 'product'`),
    index("knowledge_chunks_fts_idx").using(
      "gin",
      sql`(setweight(to_tsvector('portuguese', coalesce(${table.title}, '')), 'A') || setweight(to_tsvector('portuguese', coalesce(${table.content}, '')), 'B'))`,
    ),
    index("knowledge_chunks_source_idx").on(table.sourceType, table.sourceId),
    check(
      "knowledge_chunks_source_type_check",
      sql`${table.sourceType} IN ('help_topic', 'product')`,
    ),
  ],
);
