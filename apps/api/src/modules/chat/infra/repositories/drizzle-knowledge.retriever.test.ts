import { describe, expect, it } from "vitest";

import type { RetrievedKnowledgeChunk } from "../../domain/chat.types.ts";
import {
  buildKnowledgeFtsQuery,
  extractHelpSearchTerms,
  fuseKnowledgeRrf,
} from "./drizzle-knowledge.retriever.ts";

const serializeSql = (chunk: unknown): string => {
  if (typeof chunk === "string") return chunk;
  if (Array.isArray(chunk)) return chunk.map(serializeSql).join("");
  if (typeof chunk === "object" && chunk !== null) {
    if ("value" in chunk) return serializeSql((chunk as { value: unknown }).value);
    if ("queryChunks" in chunk) {
      return serializeSql((chunk as { queryChunks: unknown }).queryChunks);
    }
    if ("name" in chunk) return String((chunk as { name: unknown }).name);
  }
  return "";
};

const makeChunk = (
  id: string,
  helpTopicId: string,
  title: string,
  similarity = 0.75,
): RetrievedKnowledgeChunk => ({
  id,
  sourceType: "help_topic",
  sourceId: helpTopicId,
  title,
  content: `Conteúdo de ${title}`,
  metadata: {
    domain: `Base Spinova · ${helpTopicId}`,
    helpTopicId,
  },
  similarity,
});

describe("DrizzleKnowledgeRetriever hybrid helpers", () => {
  it("extracts acronyms, numbers, and exact policy terms while filtering conversational noise", () => {
    expect(extractHelpSearchTerms("Tem desconto pagando no PIX?")).toEqual({
      phrase: "desconto pagando pix",
      terms: ["desconto", "pagando", "pix"],
      broadQuery: "desconto OR pagando OR pix",
    });

    expect(extractHelpSearchTerms("Qual a diferença entre SEDEX e PAC?")).toEqual({
      phrase: "diferença entre sedex pac",
      terms: ["diferença", "entre", "sedex", "pac"],
      broadQuery: "diferença OR entre OR sedex OR pac",
    });

    expect(extractHelpSearchTerms("O que significa vinil 180g?")).toEqual({
      phrase: "180g",
      terms: ["180g"],
      broadQuery: "180g",
    });

    expect(
      extractHelpSearchTerms("Posso devolver o disco em até 7 dias?"),
    ).toEqual({
      phrase: "devolver 7 dias",
      terms: ["devolver", "7", "dias"],
      broadQuery: "devolver OR 7 OR dias",
    });

    expect(
      extractHelpSearchTerms("Como funciona a embalagem Mailing Armor?"),
    ).toEqual({
      phrase: "embalagem mailing armor",
      terms: ["embalagem", "mailing", "armor"],
      broadQuery: "embalagem OR mailing OR armor",
    });

    expect(extractHelpSearchTerms("A Spinova cumpre a LGPD?")).toEqual({
      phrase: "cumpre lgpd",
      terms: ["cumpre", "lgpd"],
      broadQuery: "cumpre OR lgpd",
    });
  });

  it("falls back to store-generic terms when no narrower terms exist and returns empty for pure stopwords", () => {
    expect(extractHelpSearchTerms("Sobre vinil")).toEqual({
      phrase: "vinil",
      terms: ["vinil"],
      broadQuery: "vinil",
    });

    expect(extractHelpSearchTerms("Oi, como funciona isso?")).toEqual({
      phrase: "",
      terms: [],
      broadQuery: "",
    });
  });

  it("builds weighted Portuguese FTS SQL using both broad OR and strict phrase ranking", () => {
    const extracted = extractHelpSearchTerms("embalagem Mailing Armor");
    const { ftsDocument, ftsMatch, ftsScore } = buildKnowledgeFtsQuery(extracted);

    const docSql = serializeSql(ftsDocument);
    expect(docSql).toContain("to_tsvector('portuguese'");
    expect(docSql).toContain("setweight");
    expect(docSql).toContain("title");
    expect(docSql).toContain("content");

    const matchSql = serializeSql(ftsMatch);
    expect(matchSql).toContain("websearch_to_tsquery('portuguese'");
    expect(matchSql).toContain("embalagem OR mailing OR armor");

    const scoreSql = serializeSql(ftsScore);
    expect(scoreSql).toContain("ts_rank_cd");
    expect(scoreSql).toContain("embalagem mailing armor");
  });

  it("fuses vector and FTS rankings with RRF, boosting dual hits and enforcing maxPerSource", () => {
    const pixSection = makeChunk("c-pix-1", "payments", "PIX 5% desconto", 0.72);
    const pixFaq = makeChunk("c-pix-2", "payments", "FAQ PIX", 0.68);
    const boleto = makeChunk("c-pix-3", "payments", "Boleto Bancário", 0.65);
    const delivery = makeChunk("c-del-1", "delivery", "SEDEX Express", 0.82);

    // Vector ranked delivery #1, pixSection #2, pixFaq #3, boleto #4
    // Lexical (FTS) ranked pixSection #1, pixFaq #2, boleto #3
    const fused = fuseKnowledgeRrf(
      [
        { rank: 1, chunk: delivery },
        { rank: 2, chunk: pixSection },
        { rank: 3, chunk: pixFaq },
        { rank: 4, chunk: boleto },
      ],
      [
        { rank: 1, chunk: pixSection },
        { rank: 2, chunk: pixFaq },
        { rank: 3, chunk: boleto },
      ],
      { limit: 5, maxPerSource: 2 },
    );

    // Dual-signal hits (pixSection, pixFaq) rise above single-signal delivery,
    // and boleto is capped by maxPerSource: 2 for "payments".
    expect(fused.map((c) => c.id)).toEqual(["c-pix-1", "c-pix-2", "c-del-1"]);
  });

  it("still returns FTS results when vector search is empty (e.g. embed timeout)", () => {
    const lgpd = makeChunk("c-lgpd", "security", "Conformidade com a LGPD", 0.4);
    const fused = fuseKnowledgeRrf([], [{ rank: 1, chunk: lgpd }], {
      limit: 5,
      maxPerSource: 2,
    });

    expect(fused).toEqual([lgpd]);
  });
});
