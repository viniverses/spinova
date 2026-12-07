import { describe, expect, it } from "vitest";

import { albums, products } from "@spinova/database";

import {
  buildFilterConditions,
  buildFilterOrderClauses,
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
});
