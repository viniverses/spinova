import { describe, expect, it } from "vitest";

import { CHAT_TOOL_NAMES } from "../../domain/chat-tools.ts";
import { ZodChatToolRegistry } from "./zod-chat-tool.registry.ts";

describe("ZodChatToolRegistry", () => {
  const registry = new ZodChatToolRegistry();

  it("generates OpenAI JSON schemas for all six tools with strict bounds", () => {
    expect(registry.definitions.map((t) => t.function.name)).toEqual([
      CHAT_TOOL_NAMES.QUERY_CATALOG,
      CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
      CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
      CHAT_TOOL_NAMES.GET_MY_ORDERS,
      CHAT_TOOL_NAMES.GET_MY_WISHLIST,
      CHAT_TOOL_NAMES.GET_MY_CART,
    ]);

    for (const tool of registry.definitions) {
      expect(tool.function.parameters.type).toBe("object");
      expect(tool.function.parameters.additionalProperties).toBe(false);
      expect(tool.function.parameters).not.toHaveProperty("$schema");
    }
  });

  it("validates query_catalog arguments and rejects unknown keys, invalid enums, and inverted price ranges", () => {
    expect(
      registry.parseArgs(CHAT_TOOL_NAMES.QUERY_CATALOG, {
        query: "  FKA twigs  ",
        sortBy: "price_asc",
        format: "vinyl",
        minPrice: 150,
        maxPrice: 250,
        limit: 6,
      }),
    ).toEqual({
      ok: true,
      data: {
        query: "FKA twigs",
        filter: {
          sortBy: "price_asc",
          format: "vinyl",
          minPrice: 150,
          maxPrice: 250,
        },
        limit: 6,
      },
    });

    expect(
      registry.parseArgs(CHAT_TOOL_NAMES.QUERY_CATALOG, { artist: "SZA" }).ok,
    ).toBe(false);
    expect(
      registry.parseArgs(CHAT_TOOL_NAMES.QUERY_CATALOG, { format: "mp3" }).ok,
    ).toBe(false);
    expect(
      registry.parseArgs(CHAT_TOOL_NAMES.QUERY_CATALOG, {
        minPrice: 300,
        maxPrice: 150,
      }),
    ).toEqual({
      ok: false,
      issues: ["minPrice não pode ser maior que maxPrice."],
    });
  });

  it("validates recommendations and help arguments with defaults and fallback query", () => {
    expect(
      registry.parseArgs(CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS, {
        genreOrMood: "  jazz  ",
      }),
    ).toEqual({
      ok: true,
      data: { genreOrMood: "jazz", limit: 4 },
    });

    expect(
      registry.parseArgs(
        CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
        {},
        "Qual o prazo de entrega?",
      ),
    ).toEqual({
      ok: true,
      data: { query: "Qual o prazo de entrega?" },
    });

    expect(
      registry.parseArgs(CHAT_TOOL_NAMES.SEARCH_STORE_HELP, {}, "   ").ok,
    ).toBe(false);
  });
});
