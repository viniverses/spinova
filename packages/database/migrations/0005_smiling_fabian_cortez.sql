DROP INDEX IF EXISTS "knowledge_chunks_embedding_idx";--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at" AT TIME ZONE 'UTC';--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD COLUMN "content_hash" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_chunks_help_embedding_idx" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops) WHERE "knowledge_chunks"."source_type" = 'help_topic';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_chunks_product_embedding_idx" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops) WHERE "knowledge_chunks"."source_type" = 'product';--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_source_type_check" CHECK ("knowledge_chunks"."source_type" IN ('help_topic', 'product'));