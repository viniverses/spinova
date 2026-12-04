import { db, knowledgeChunks } from "@spinova/database";
import {
  and,
  asc,
  cosineDistance,
  desc,
  eq,
  lt,
  sql,
  type SQL,
} from "@spinova/database/query";

import { RepositoryError } from "../../../../database/errors/repository.ts";
import type {
  HybridKnowledgeSearchInput,
  KnowledgeRetrieverPort,
  KnowledgeSearchOptions,
} from "../../application/chat.ports.ts";
import type { RetrievedKnowledgeChunk } from "../../domain/chat.types.ts";

const RRF_K = 60;
const MIN_CANDIDATE_POOL = 20;
const MAX_HELP_TERMS = 12;

const HELP_CONVERSATIONAL_STOPWORDS = new Set([
  "a",
  "agora",
  "ai",
  "ainda",
  "algo",
  "algum",
  "alguma",
  "algumas",
  "alguns",
  "aqui",
  "as",
  "ate",
  "bem",
  "boa",
  "bom",
  "com",
  "como",
  "da",
  "das",
  "de",
  "dela",
  "dele",
  "do",
  "dos",
  "e",
  "ela",
  "ele",
  "em",
  "essa",
  "esse",
  "esta",
  "este",
  "eu",
  "fazer",
  "funciona",
  "funcionam",
  "gostaria",
  "ha",
  "isso",
  "ja",
  "mais",
  "me",
  "menos",
  "meu",
  "meus",
  "minha",
  "minhas",
  "muito",
  "na",
  "nao",
  "nas",
  "no",
  "nos",
  "o",
  "oi",
  "ola",
  "onde",
  "os",
  "ou",
  "para",
  "pela",
  "pelo",
  "pode",
  "podem",
  "poderia",
  "por",
  "porque",
  "posso",
  "pra",
  "preciso",
  "quais",
  "qual",
  "quando",
  "quanto",
  "que",
  "queria",
  "quero",
  "saber",
  "se",
  "sem",
  "ser",
  "seu",
  "seus",
  "significa",
  "sim",
  "sobre",
  "sua",
  "suas",
  "tambem",
  "tem",
  "ter",
  "tudo",
  "um",
  "uma",
  "umas",
  "uns",
  "ver",
  "voce",
  "voces",
]);

const HELP_GENERIC_STORE_TERMS = new Set([
  "album",
  "albuns",
  "compra",
  "comprar",
  "compras",
  "disco",
  "discos",
  "item",
  "itens",
  "loja",
  "lp",
  "lps",
  "pedido",
  "pedidos",
  "produto",
  "produtos",
  "spinova",
  "vinil",
  "vinis",
]);

const HELP_TOKEN_RE = /[\p{L}\p{N}]+(?:[-/][\p{L}\p{N}]+)*/gu;

const stripAccents = (value: string): string =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export interface ExtractedHelpSearchTerms {
  phrase: string;
  terms: string[];
  broadQuery: string;
}

export const extractHelpSearchTerms = (
  query: string,
): ExtractedHelpSearchTerms => {
  const rawTokens = query.toLowerCase().match(HELP_TOKEN_RE) ?? [];
  const nonStopwordTokens: string[] = [];
  const seen = new Set<string>();

  for (const token of rawTokens) {
    const ascii = stripAccents(token);
    const isNumeric = /^\d+$/.test(token);
    if (!isNumeric && token.length < 2) continue;
    if (HELP_CONVERSATIONAL_STOPWORDS.has(ascii)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    nonStopwordTokens.push(token);
  }

  if (nonStopwordTokens.length === 0) {
    return { phrase: "", terms: [], broadQuery: "" };
  }

  const specificTokens = nonStopwordTokens.filter(
    (token) => !HELP_GENERIC_STORE_TERMS.has(stripAccents(token)),
  );
  const selected = (
    specificTokens.length > 0 ? specificTokens : nonStopwordTokens
  ).slice(0, MAX_HELP_TERMS);

  return {
    phrase: selected.join(" "),
    terms: selected,
    broadQuery: selected.join(" OR "),
  };
};

export interface KnowledgeFtsQueryParts {
  ftsDocument: SQL;
  ftsMatch: SQL;
  ftsScore: SQL<number>;
}

export const buildKnowledgeFtsQuery = (
  extracted: ExtractedHelpSearchTerms,
): KnowledgeFtsQueryParts => {
  const ftsDocument = sql`(setweight(to_tsvector('portuguese', coalesce(${knowledgeChunks.title}, '')), 'A') || setweight(to_tsvector('portuguese', coalesce(${knowledgeChunks.content}, '')), 'B'))`;
  const broadTsQuery = sql`websearch_to_tsquery('portuguese', ${extracted.broadQuery})`;
  const strictTsQuery = sql`websearch_to_tsquery('portuguese', ${extracted.phrase})`;
  const ftsMatch = sql`(${ftsDocument} @@ ${broadTsQuery})`;
  const ftsScore = sql<number>`(
    ts_rank_cd(${ftsDocument}, ${broadTsQuery})
    + CASE WHEN ${ftsDocument} @@ ${strictTsQuery}
        THEN (ts_rank_cd(${ftsDocument}, ${strictTsQuery}) * 2.0) + 0.5
        ELSE 0
      END
  )`;

  return { ftsDocument, ftsMatch, ftsScore };
};

export interface RankedKnowledgeChunk {
  chunk: RetrievedKnowledgeChunk;
  rank: number;
}

const applySourceCap = (
  chunks: RetrievedKnowledgeChunk[],
  limit: number,
  maxPerSource?: number,
): RetrievedKnowledgeChunk[] => {
  const cap =
    maxPerSource !== undefined && maxPerSource > 0 ? maxPerSource : undefined;
  const results: RetrievedKnowledgeChunk[] = [];
  const countBySource = new Map<string, number>();

  for (const chunk of chunks) {
    if (results.length >= limit) break;

    if (cap !== undefined) {
      const groupKey = chunk.metadata.helpTopicId ?? chunk.sourceId;
      const current = countBySource.get(groupKey) ?? 0;
      if (current >= cap) continue;
      countBySource.set(groupKey, current + 1);
    }

    results.push(chunk);
  }

  return results;
};

export const fuseKnowledgeRrf = (
  vectorRanked: RankedKnowledgeChunk[],
  lexicalRanked: RankedKnowledgeChunk[],
  options: { limit: number; maxPerSource?: number },
): RetrievedKnowledgeChunk[] => {
  if (options.limit <= 0) return [];

  const rrfById = new Map<string, number>();
  const chunkById = new Map<string, RetrievedKnowledgeChunk>();

  for (const entry of vectorRanked) {
    rrfById.set(
      entry.chunk.id,
      (rrfById.get(entry.chunk.id) ?? 0) + 1 / (RRF_K + entry.rank),
    );
    chunkById.set(entry.chunk.id, entry.chunk);
  }

  for (const entry of lexicalRanked) {
    rrfById.set(
      entry.chunk.id,
      (rrfById.get(entry.chunk.id) ?? 0) + 1 / (RRF_K + entry.rank),
    );
    const existing = chunkById.get(entry.chunk.id);
    if (!existing) {
      chunkById.set(entry.chunk.id, entry.chunk);
    }
  }

  if (rrfById.size === 0) return [];

  const merged = [...rrfById.entries()]
    .sort((a, b) => {
      const scoreDiff = b[1] - a[1];
      if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
      const simA = chunkById.get(a[0])?.similarity ?? 0;
      const simB = chunkById.get(b[0])?.similarity ?? 0;
      return simB - simA;
    })
    .map(([id]) => chunkById.get(id)!)
    .filter((chunk): chunk is RetrievedKnowledgeChunk => chunk !== undefined);

  return applySourceCap(merged, options.limit, options.maxPerSource);
};

export class DrizzleKnowledgeRetriever implements KnowledgeRetrieverPort {
  async searchSimilar(
    embedding: number[],
    options: KnowledgeSearchOptions,
  ): Promise<RetrievedKnowledgeChunk[]> {
    if (options.limit <= 0 || embedding.length === 0) return [];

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

      const mapped: RetrievedKnowledgeChunk[] = rows.map((row) => ({
        id: row.id,
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        title: row.title,
        content: row.content,
        metadata: row.metadata,
        similarity: Math.max(0, Math.min(1, 1 - Number(row.distance))),
      }));

      return applySourceCap(mapped, options.limit, maxPerSource);
    } catch (error) {
      throw new RepositoryError("searchSimilar", "knowledge_chunks", error);
    }
  }

  async searchHybrid(
    input: HybridKnowledgeSearchInput,
  ): Promise<RetrievedKnowledgeChunk[]> {
    if (input.limit <= 0) return [];

    const queryEmbedding = input.queryEmbedding ?? [];
    const extracted = extractHelpSearchTerms(input.query);
    const hasEmbedding = queryEmbedding.length > 0;
    const hasLexical = extracted.terms.length > 0;

    if (!hasEmbedding && !hasLexical) return [];

    const candidateLimit = Math.max(input.limit * 4, MIN_CANDIDATE_POOL);

    try {
      const [vectorRanked, lexicalRanked] = await Promise.all([
        hasEmbedding
          ? (async (): Promise<RankedKnowledgeChunk[]> => {
              const distance = cosineDistance(
                knowledgeChunks.embedding,
                queryEmbedding,
              );
              const conditions: SQL[] = [
                eq(knowledgeChunks.sourceType, input.sourceType),
              ];

              if (input.minSimilarity !== undefined) {
                conditions.push(lt(distance, 1 - input.minSimilarity));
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
                .where(and(...conditions))
                .orderBy(asc(distance))
                .limit(candidateLimit);

              return rows.map((row, idx) => ({
                rank: idx + 1,
                chunk: {
                  id: row.id,
                  sourceType: row.sourceType,
                  sourceId: row.sourceId,
                  title: row.title,
                  content: row.content,
                  metadata: row.metadata,
                  similarity: Math.max(
                    0,
                    Math.min(1, 1 - Number(row.distance)),
                  ),
                },
              }));
            })()
          : Promise.resolve([]),

        hasLexical
          ? (async (): Promise<RankedKnowledgeChunk[]> => {
              const { ftsMatch, ftsScore } = buildKnowledgeFtsQuery(extracted);

              const rows = await db
                .select({
                  id: knowledgeChunks.id,
                  sourceType: knowledgeChunks.sourceType,
                  sourceId: knowledgeChunks.sourceId,
                  title: knowledgeChunks.title,
                  content: knowledgeChunks.content,
                  metadata: knowledgeChunks.metadata,
                  ftsScore,
                })
                .from(knowledgeChunks)
                .where(
                  and(
                    eq(knowledgeChunks.sourceType, input.sourceType),
                    ftsMatch,
                  ),
                )
                .orderBy(desc(ftsScore))
                .limit(candidateLimit);

              return rows.map((row, idx) => {
                const rawScore = Math.max(0, Number(row.ftsScore));
                return {
                  rank: idx + 1,
                  chunk: {
                    id: row.id,
                    sourceType: row.sourceType,
                    sourceId: row.sourceId,
                    title: row.title,
                    content: row.content,
                    metadata: row.metadata,
                    similarity: rawScore / (1 + rawScore),
                  },
                };
              });
            })()
          : Promise.resolve([]),
      ]);

      return fuseKnowledgeRrf(vectorRanked, lexicalRanked, {
        limit: input.limit,
        maxPerSource: input.maxPerSource,
      });
    } catch (error) {
      throw new RepositoryError("searchHybrid", "knowledge_chunks", error);
    }
  }
}
