import { createOllamaClient } from "@spinova/ai";
import { getAllHelpTopics } from "@spinova/content";
import {
  KNOWLEDGE_EMBEDDING_DIMENSIONS,
  albums,
  artists,
  categories,
  db,
  knowledgeChunks,
  productCategories,
  productTags,
  products,
  type KnowledgeChunkMetadata,
  type KnowledgeSourceType,
} from "@spinova/database";
import { eq, lt, sql } from "@spinova/database/query";
import { env } from "@spinova/env/server";

import { EDITION_PT, FORMAT_PT } from "../../domain/catalog-labels.ts";

interface ChunkDraft {
  sourceType: KnowledgeSourceType;
  sourceId: string;
  chunkKey: string;
  title: string;
  content: string;
  metadata: KnowledgeChunkMetadata;
}

const EMBED_BATCH_SIZE = 20;

const groupValues = <T>(
  rows: T[],
  getKey: (row: T) => string,
  getValue: (row: T) => string,
): Map<string, string[]> => {
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const key = getKey(row);
    const list = map.get(key) ?? [];
    list.push(getValue(row));
    map.set(key, list);
  }
  return map;
};

const buildHelpChunks = (): ChunkDraft[] => {
  const chunks: ChunkDraft[] = [];

  for (const topic of getAllHelpTopics()) {
    const metadata: KnowledgeChunkMetadata = {
      domain: `Base Spinova · ${topic.badge}`,
      helpTopicId: topic.id,
    };

    topic.sections.forEach((section, index) => {
      const tipsBlock =
        section.tips && section.tips.length > 0
          ? `\nDicas:\n${section.tips.map((tip) => `- ${tip}`).join("\n")}`
          : "";

      chunks.push({
        sourceType: "help_topic",
        sourceId: topic.id,
        chunkKey: `help:${topic.id}:section:${index}`,
        title: `${topic.title} — ${section.title}`,
        content: `${topic.title} — ${topic.label} (${topic.subtitle})\n${section.title}: ${section.description}${tipsBlock}`,
        metadata,
      });
    });

    topic.faqs.forEach((faq, index) => {
      chunks.push({
        sourceType: "help_topic",
        sourceId: topic.id,
        chunkKey: `help:${topic.id}:faq:${index}`,
        title: `${topic.title} — FAQ`,
        content: `${topic.title} — ${topic.label}\nPergunta: ${faq.question}\nResposta: ${faq.answer}`,
        metadata,
      });
    });
  }

  return chunks;
};

const buildProductChunks = async (): Promise<ChunkDraft[]> => {
  const [productRows, tagRows, categoryRows] = await Promise.all([
    db
      .select({
        id: products.id,
        title: albums.title,
        artistName: artists.name,
        genre: albums.genre,
        releaseDate: albums.releaseDate,
        format: products.format,
        edition: products.edition,
        isImported: products.isImported,
        description: albums.description,
      })
      .from(products)
      .innerJoin(albums, eq(products.albumId, albums.id))
      .innerJoin(artists, eq(albums.artistId, artists.id)),
    db
      .select({ productId: productTags.productId, tag: productTags.tag })
      .from(productTags),
    db
      .select({
        productId: productCategories.productId,
        name: categories.name,
      })
      .from(productCategories)
      .innerJoin(categories, eq(productCategories.categoryId, categories.id)),
  ]);

  const tagsByProduct = groupValues(
    tagRows,
    (r) => r.productId,
    (r) => r.tag,
  );
  const categoriesByProduct = groupValues(
    categoryRows,
    (r) => r.productId,
    (r) => r.name,
  );

  return productRows.map((row) => {
    const tags = tagsByProduct.get(row.id) ?? [];
    const cats = categoriesByProduct.get(row.id) ?? [];

    const lines = [
      `Álbum: ${row.title}`,
      `Artista: ${row.artistName}`,
      `Formato: ${FORMAT_PT[row.format]} | Edição: ${EDITION_PT[row.edition]} | Origem: ${row.isImported ? "Importado" : "Nacional"}`,
      row.genre ? `Gênero: ${row.genre}` : null,
      row.releaseDate ? `Lançamento: ${row.releaseDate}` : null,
      cats.length > 0 ? `Categorias: ${cats.join(", ")}` : null,
      tags.length > 0 ? `Tags: ${tags.join(", ")}` : null,
      row.description ? `Descrição: ${row.description}` : null,
    ].filter((line): line is string => line !== null);

    return {
      sourceType: "product",
      sourceId: row.id,
      chunkKey: `product:${row.id}`,
      title: `${row.title} — ${row.artistName}`,
      content: lines.join("\n"),
      metadata: {
        domain: "Catálogo Spinova",
        productId: row.id,
      },
    };
  });
};

const run = async () => {
  const ollama = createOllamaClient();

  console.log(
    `[rag:index] Connecting to Ollama at ${env.OLLAMA_BASE_URL} (embed model: ${env.OLLAMA_EMBED_MODEL})`,
  );

  const helpChunks = buildHelpChunks();
  const productChunks = await buildProductChunks();
  const allChunks = [...helpChunks, ...productChunks];

  console.log(
    `[rag:index] Prepared ${helpChunks.length} help chunks and ${productChunks.length} product chunks.`,
  );

  const now = new Date();
  let indexedCount = 0;

  for (let offset = 0; offset < allChunks.length; offset += EMBED_BATCH_SIZE) {
    const batch = allChunks.slice(offset, offset + EMBED_BATCH_SIZE);
    const embeddings = await ollama.embed(
      batch.map((item) => `search_document: ${item.content}`),
    );

    if (embeddings.length !== batch.length) {
      throw new Error(
        `Expected ${batch.length} embeddings from Ollama, received ${embeddings.length}.`,
      );
    }

    const values = batch.map((chunk, i) => {
      const embedding = embeddings[i]!;
      if (embedding.length !== KNOWLEDGE_EMBEDDING_DIMENSIONS) {
        throw new Error(
          `Embedding dimension mismatch: expected ${KNOWLEDGE_EMBEDDING_DIMENSIONS}, received ${embedding.length} from "${env.OLLAMA_EMBED_MODEL}".`,
        );
      }

      return { ...chunk, embedding, updatedAt: now };
    });

    await db
      .insert(knowledgeChunks)
      .values(values)
      .onConflictDoUpdate({
        target: knowledgeChunks.chunkKey,
        set: {
          title: sql`excluded.title`,
          content: sql`excluded.content`,
          metadata: sql`excluded.metadata`,
          embedding: sql`excluded.embedding`,
          updatedAt: sql`excluded.updated_at`,
        },
      });

    indexedCount += batch.length;
    console.log(`[rag:index] Indexed ${indexedCount}/${allChunks.length} chunks`);
  }

  if (allChunks.length > 0) {
    await db
      .delete(knowledgeChunks)
      .where(lt(knowledgeChunks.updatedAt, now));
  }

  console.log("[rag:index] Knowledge base indexing completed.");
};

run()
  .catch((error) => {
    console.error("[rag:index] Failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$client.end();
  });
