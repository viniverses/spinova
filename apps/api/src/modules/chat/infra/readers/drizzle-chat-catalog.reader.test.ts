import { describe, expect, it, vi } from "vitest";

import { albums, products } from "@spinova/database";
import {
  DrizzleChatCatalogReader,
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

describe("DrizzleChatCatalogReader", () => {
  it("builds SQL filter conditions and deterministic ordering", () => {
    expect(buildFilterConditions({ sortBy: "price_asc" })).toHaveLength(0);
    expect(
      buildFilterConditions(
        {
          inStockOnly: true,
          format: "vinyl",
          edition: "colored",
          isImported: true,
          onSale: true,
          minPrice: 150,
          maxPrice: 250,
        },
        ["prod-excluded"],
      ),
    ).toHaveLength(9);

    const ascClauses = buildFilterOrderClauses("price_asc");
    expect(ascClauses[0]?.queryChunks).toContain(products.price);
    expect(serializeSql(ascClauses[0])).toContain("asc");

    const releaseClauses = buildFilterOrderClauses("release_desc");
    expect(releaseClauses[0]?.queryChunks).toContain(albums.releaseDate);
    expect(serializeSql(releaseClauses[0])).toContain("DESC NULLS LAST");
  });

  it("skips pgvector query cleanly on embedding dimension mismatch", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const reader = new DrizzleChatCatalogReader(768);
      expect(
        await reader.searchByVector({ queryEmbedding: [0.1, 0.2], limit: 4 }),
      ).toEqual([]);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("expected 768, received 2"),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });
});
