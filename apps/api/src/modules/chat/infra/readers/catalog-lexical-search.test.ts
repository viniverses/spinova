import { describe, expect, it } from "vitest";

import {
  extractLexicalSearchTerms,
  filterScoredCatalogMatches,
} from "./catalog-lexical-search.ts";

describe("extractLexicalSearchTerms", () => {
  it("preserves partial title and artist queries", () => {
    expect(extractLexicalSearchTerms("Dark Side")).toEqual({
      phrase: "dark side",
      terms: ["dark side", "dark", "side"],
      genreTerms: ["dark side", "dark-side", "dark", "side"],
    });

    expect(extractLexicalSearchTerms("Miles")).toEqual({
      phrase: "miles",
      terms: ["miles"],
      genreTerms: ["miles"],
    });
  });

  it("strips Portuguese conversational stopwords while preserving catalog terms", () => {
    const result = extractLexicalSearchTerms(
      "vocês têm o vinil Flower Boy do Tyler?",
    );

    expect(result.phrase).toBe("flower boy tyler");
    expect(result.terms).toContain("flower boy");
    expect(result.terms).toContain("tyler");
    expect(result.terms).not.toContain("vinil");
    expect(result.terms).not.toContain("voces");
  });

  it("keeps English articles inside phrases without emitting them as standalone tokens", () => {
    const result = extractLexicalSearchTerms("The xx");

    expect(result.phrase).toBe("the xx");
    expect(result.terms).toEqual(["the xx"]);
  });

  it("preserves dotted abbreviations, ampersand genres, and hyphenated genre variants", () => {
    expect(extractLexicalSearchTerms("tem discos de R&B?")).toEqual({
      phrase: "r&b",
      terms: ["r&b"],
      genreTerms: ["r&b"],
    });

    expect(extractLexicalSearchTerms("vocês têm algo do R.E.M.?")).toEqual({
      phrase: "r.e.m.",
      terms: ["r.e.m."],
      genreTerms: ["r.e.m."],
    });

    const usGirls = extractLexicalSearchTerms("U.S. Girls");
    expect(usGirls.phrase).toBe("u.s. girls");
    expect(usGirls.terms).toContain("u.s. girls");
    expect(usGirls.terms).toContain("girls");

    const hipHop = extractLexicalSearchTerms("quero vinil de Hip-Hop");
    expect(hipHop.terms).toContain("hip-hop");
    expect(hipHop.genreTerms).toContain("hip-hop");
    expect(hipHop.genreTerms).toContain("hip hop");
  });

  it("does not starve trailing artist or album tokens on long queries", () => {
    const result = extractLexicalSearchTerms(
      "oi amigo, queria saber se vocês têm algum disco bom de rock psicodélico do Pink Floyd?",
    );

    expect(result.terms).toContain("pink floyd");
    expect(result.terms).toContain("floyd");
    expect(result.terms).toContain("rock");
    expect(result.terms).not.toContain("amigo");
    expect(result.terms).not.toContain("saber");
  });

  it("prioritizes the latest turn in multi-line follow-up queries without cross-line bigrams", () => {
    const result = extractLexicalSearchTerms(
      "vocês têm Flower Boy do Tyler?\ne do Frank Ocean?",
    );

    expect(result.phrase).toBe("frank ocean");
    expect(result.terms).toContain("frank ocean");
    expect(result.terms).toContain("frank");
    expect(result.terms).toContain("ocean");
    expect(result.terms).toContain("flower boy");
    expect(result.terms).not.toContain("tyler frank");
  });

  it("adds accent-stripped variants when accented query terms are present", () => {
    const result = extractLexicalSearchTerms("Construção do Chico");

    expect(result.terms).toContain("construção");
    expect(result.terms).toContain("construcao");
    expect(result.terms).toContain("chico");
  });

  it("drops noisy conversational words from policy questions", () => {
    const result = extractLexicalSearchTerms("posso ver o prazo de entrega?");

    expect(result.terms).not.toContain("posso");
    expect(result.terms).not.toContain("ver");
  });

  it("returns empty terms for very short or stopword-only inputs", () => {
    expect(extractLexicalSearchTerms("a")).toEqual({
      phrase: "",
      terms: [],
      genreTerms: [],
    });
    expect(extractLexicalSearchTerms("tem vinil em estoque?")).toEqual({
      phrase: "",
      terms: [],
      genreTerms: [],
    });
    expect(extractLexicalSearchTerms("qual o vinil mais caro da loja?")).toEqual(
      {
        phrase: "",
        terms: [],
        genreTerms: [],
      },
    );
    expect(
      extractLexicalSearchTerms("qual o vinil mais barato da loja?"),
    ).toEqual({
      phrase: "",
      terms: [],
      genreTerms: [],
    });
  });
});

describe("filterScoredCatalogMatches", () => {
  it("drops weak matches below the minimum score floor", () => {
    const filtered = filterScoredCatalogMatches(
      [
        { id: "a", matchScore: 1.5 },
        { id: "b", matchScore: 0.9 },
      ],
      4,
    );

    expect(filtered.map((item) => item.id)).toEqual(["a"]);
  });

  it("drops trailing noise when there is a high-confidence top match", () => {
    const filtered = filterScoredCatalogMatches(
      [
        { id: "exact-album", matchScore: 6.5 },
        { id: "same-album-deluxe", matchScore: 6.5 },
        { id: "weak-side-match", matchScore: 1.8 },
      ],
      4,
    );

    expect(filtered.map((item) => item.id)).toEqual([
      "exact-album",
      "same-album-deluxe",
    ]);
  });

  it("keeps secondary artist matches alongside a title+artist hit", () => {
    const filtered = filterScoredCatalogMatches(
      [
        { id: "flower-boy", matchScore: 4.5 },
        { id: "igor-same-artist", matchScore: 2.0 },
        { id: "unrelated-boy", matchScore: 1.2 },
      ],
      4,
    );

    expect(filtered.map((item) => item.id)).toEqual([
      "flower-boy",
      "igor-same-artist",
    ]);
  });
});
