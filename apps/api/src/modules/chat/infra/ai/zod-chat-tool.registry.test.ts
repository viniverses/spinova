import { describe, expect, it } from "vitest";

import { CHAT_TOOL_NAMES } from "../../domain/chat-tools.ts";
import { ZodChatToolRegistry } from "./zod-chat-tool.registry.ts";

describe("ZodChatToolRegistry", () => {
  const registry = new ZodChatToolRegistry();

  it("generates OpenAI JSON schemas for all six tools with strict bounds", () => {
    const names = registry.definitions.map((tool) => tool.function.name);
    expect(names).toEqual([
      CHAT_TOOL_NAMES.QUERY_CATALOG,
      CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
      CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
      CHAT_TOOL_NAMES.GET_MY_ORDERS,
      CHAT_TOOL_NAMES.GET_MY_WISHLIST,
      CHAT_TOOL_NAMES.GET_MY_CART,
    ]);

    for (const tool of registry.definitions) {
      expect(tool.type).toBe("function");
      expect(tool.function.description.length).toBeGreaterThan(20);
      expect(tool.function.parameters.type).toBe("object");
      expect(tool.function.parameters.additionalProperties).toBe(false);
      expect(tool.function.parameters).not.toHaveProperty("$schema");
    }

    const queryCatalogParams = registry.definitions[0]!.function.parameters as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(queryCatalogParams.properties.limit).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 6,
    });
    expect(queryCatalogParams.properties.minPrice).toMatchObject({
      type: "number",
      minimum: 0,
    });
    expect(queryCatalogParams.properties.maxPrice).toMatchObject({
      type: "number",
      exclusiveMinimum: 0,
    });
  });

  it("parses valid query_catalog arguments, coerces harmless LLM quirks, and clamps oversized limit", () => {
    expect(
      registry.parseQueryCatalogArgs({
        query: "  FKA twigs  ",
        sortBy: "price_asc",
        format: "vinyl",
        edition: "colored",
        isImported: "true",
        onSale: false,
        inStockOnly: true,
        minPrice: "150.5",
        maxPrice: 250,
        limit: 99,
      }),
    ).toEqual({
      ok: true,
      data: {
        query: "FKA twigs",
        filter: {
          sortBy: "price_asc",
          format: "vinyl",
          edition: "colored",
          isImported: true,
          onSale: false,
          inStockOnly: true,
          minPrice: 150.5,
          maxPrice: 250,
        },
        limit: 6,
      },
    });

    expect(
      registry.parseQueryCatalogArgs({
        query: "   ",
        minPrice: 0,
        sortBy: null,
      }),
    ).toEqual({
      ok: true,
      data: {
        query: undefined,
        filter: { minPrice: 0 },
        limit: 4,
      },
    });
  });

  it("rejects unknown keys, invalid enums, negative prices, and inverted price ranges with Portuguese issues", () => {
    const unknownKey = registry.parseQueryCatalogArgs({ artist: "SZA" });
    expect(unknownKey.ok).toBe(false);
    if (!unknownKey.ok) {
      expect(unknownKey.issues[0]).toContain("'artist'");
      expect(unknownKey.issues[0]).toContain("query");
    }

    const invalidEnumAndPrice = registry.parseQueryCatalogArgs({
      sortBy: "cheapest",
      format: "mp3",
      maxPrice: -10,
    });
    expect(invalidEnumAndPrice.ok).toBe(false);
    if (!invalidEnumAndPrice.ok) {
      expect(invalidEnumAndPrice.issues.length).toBeGreaterThanOrEqual(3);
      expect(invalidEnumAndPrice.issues.join(" ")).toContain("'format'");
      expect(invalidEnumAndPrice.issues.join(" ")).toContain("'maxPrice'");
    }

    const invertedRange = registry.parseQueryCatalogArgs({
      minPrice: 300,
      maxPrice: 150,
    });
    expect(invertedRange).toEqual({
      ok: false,
      issues: ["Parâmetro 'minPrice' não pode ser maior que 'maxPrice'."],
    });
  });

  it("validates recommendation and help arguments with defaults, fallback, and strict unknown key rejection", () => {
    expect(
      registry.parseRecommendationsArgs({ genreOrMood: "  jazz  ", limit: 10 }),
    ).toEqual({
      ok: true,
      data: { genreOrMood: "jazz", limit: 6 },
    });

    expect(registry.parseRecommendationsArgs({ mood: "calmo" }).ok).toBe(false);

    expect(
      registry.parseSearchHelpArgs({}, "Qual o prazo de entrega?"),
    ).toEqual({
      ok: true,
      data: { query: "Qual o prazo de entrega?" },
    });

    expect(registry.parseSearchHelpArgs({}, "   ").ok).toBe(false);
    expect(registry.parseSearchHelpArgs({ topic: "frete" }, "frete").ok).toBe(
      false,
    );
  });
});
