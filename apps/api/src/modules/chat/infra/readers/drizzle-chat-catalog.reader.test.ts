import { describe, expect, it, vi } from "vitest";

import { albums, products } from "@spinova/database";
import type { ChatRecommendedProduct } from "../../domain/chat.types.ts";
import {
  DrizzleChatCatalogReader,
  applyPriceTiesAndSlice,
  buildFilterConditions,
  buildFilterOrderClauses,
  buildTextMatchCondition,
  extractCatalogSearchTokens,
  foldAccents,
} from "./drizzle-chat-catalog.reader.ts";

const DRIZZLE_NAME = Symbol.for("drizzle:Name");

const serializeSql = (chunk: unknown): string => {
  if (typeof chunk === "string") return chunk;
  if (Array.isArray(chunk)) return chunk.map(serializeSql).join("");
  if (typeof chunk === "object" && chunk !== null) {
    if (DRIZZLE_NAME in chunk) {
      return String((chunk as Record<symbol, unknown>)[DRIZZLE_NAME]);
    }
    if ("value" in chunk) return serializeSql((chunk as { value: unknown }).value);
    if ("queryChunks" in chunk) {
      return serializeSql((chunk as { queryChunks: unknown }).queryChunks);
    }
    if ("name" in chunk) return String((chunk as { name: unknown }).name);
  }
  return "";
};

const makeProduct = (id: string, price: string): ChatRecommendedProduct => ({
  id,
  title: `Album ${id}`,
  artist: { id: `art-${id}`, name: `Artist ${id}`, slug: `artist-${id}` },
  price,
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 5,
  inStock: true,
  isImported: false,
  genre: null,
  releaseDate: "2023-01-01",
  image: null,
});

describe("DrizzleChatCatalogReader query builders", () => {
  it("only applies in-stock filter when inStockOnly is true", () => {
    const noStockFilter = buildFilterConditions({ sortBy: "price_asc" });
    expect(noStockFilter).toHaveLength(0);

    const explicitInStock = buildFilterConditions({
      sortBy: "price_asc",
      inStockOnly: true,
    });
    expect(explicitInStock).toHaveLength(1);
    expect(serializeSql(explicitInStock[0])).toContain("stock_quantity");
  });

  it("builds SQL conditions for format, edition, origin, sale, price range, and exclusions", () => {
    const conditions = buildFilterConditions(
      {
        format: "vinyl",
        edition: "colored",
        isImported: true,
        onSale: true,
        minPrice: 150,
        maxPrice: 250,
      },
      ["prod-excluded"],
    );

    // exclude + onSale(2) + edition + format + isImported + maxPrice + minPrice = 8
    expect(conditions).toHaveLength(8);
  });

  it("orders price_asc, price_desc, and release_desc deterministically", () => {
    const ascClauses = buildFilterOrderClauses("price_asc");
    expect(ascClauses).toHaveLength(3);
    expect(ascClauses[0]?.queryChunks).toContain(products.price);
    expect(serializeSql(ascClauses[0])).toContain("asc");

    const descClauses = buildFilterOrderClauses("price_desc");
    expect(descClauses).toHaveLength(3);
    expect(descClauses[0]?.queryChunks).toContain(products.price);
    expect(serializeSql(descClauses[0])).toContain("desc");

    const releaseClauses = buildFilterOrderClauses("release_desc");
    expect(releaseClauses).toHaveLength(3);
    expect(releaseClauses[0]?.queryChunks).toContain(albums.releaseDate);
    expect(serializeSql(releaseClauses[0])).toContain("DESC NULLS LAST");
  });

  it("folds accents, tokenizes compound artist+album queries, and includes tags/categories/description in SQL match", () => {
    expect(foldAccents("Pop Eletrônico Clássico")).toBe("pop eletronico classico");
    expect(extractCatalogSearchTokens("SZA SOS")).toEqual(["sza", "sos"]);
    expect(extractCatalogSearchTokens("vinil da Lana Del Rey Ocean Blvd")).toEqual([
      "lana",
      "del",
      "rey",
      "ocean",
      "blvd",
    ]);
    expect(extractCatalogSearchTokens("disco R&B LP1")).toEqual(["r&b", "lp1"]);

    const conditionSql = serializeSql(buildTextMatchCondition("SZA SOS"));
    expect(conditionSql).toContain("translate(lower(coalesce(");
    expect(conditionSql).toContain("product_tags");
    expect(conditionSql).toContain("product_categories");
    expect(conditionSql).toContain("description");
    expect(conditionSql).toContain("%sza%");
    expect(conditionSql).toContain("%sos%");
  });

  it("expands price ties past requested limit up to cap and computes hasMore accurately", () => {
    const tied = [
      makeProduct("1", "184.90"),
      makeProduct("2", "184.90"),
      makeProduct("3", "184.90"),
      makeProduct("4", "220.00"),
    ];

    const expanded = applyPriceTiesAndSlice(tied, 1, 10, "price_asc");
    expect(expanded.products.map((p) => p.id)).toEqual(["1", "2", "3"]);
    expect(expanded.includedPriceTies).toBe(true);
    expect(expanded.totalMatching).toBe(10);
    expect(expanded.hasMore).toBe(true);

    const nonPrice = applyPriceTiesAndSlice(tied, 2, 4, "relevance");
    expect(nonPrice.products.map((p) => p.id)).toEqual(["1", "2"]);
    expect(nonPrice.includedPriceTies).toBeUndefined();
    expect(nonPrice.hasMore).toBe(true);
  });

  it("skips pgvector query cleanly when embedding dimension does not match schema", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const reader = new DrizzleChatCatalogReader(768);
      const result = await reader.searchByVector({
        queryEmbedding: [0.1, 0.2, 0.3],
        limit: 4,
      });
      expect(result).toEqual([]);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("expected 768, received 3"),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });
});
