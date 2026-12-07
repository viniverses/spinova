import { describe, expect, it } from "vitest";

import {
  CHAT_TOOLS,
  CHAT_TOOL_NAMES,
  formatCartToolResult,
  formatCatalogToolResult,
  formatOrdersToolResult,
  formatRecommendationsToolResult,
  formatWishlistToolResult,
  getToolActivityLabel,
  parseQueryCatalogArgs,
  parseRecommendationsArgs,
  parseSearchHelpArgs,
} from "./chat-tools.ts";
import type { ChatRecommendedProduct } from "./chat.types.ts";

const makeProduct = (
  overrides: Partial<ChatRecommendedProduct> = {},
): ChatRecommendedProduct => ({
  id: "prod-1",
  title: "BEST",
  artist: { id: "art-1", name: "Akina Nakamori", slug: "akina-nakamori" },
  price: "184.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 8,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "1986-04-01",
  image: null,
  ...overrides,
});

describe("chat-tools", () => {
  it("exposes all six expected tool definitions with valid JSON schemas", () => {
    const names = CHAT_TOOLS.map((tool) => tool.function.name);
    expect(names).toEqual([
      CHAT_TOOL_NAMES.QUERY_CATALOG,
      CHAT_TOOL_NAMES.GET_PERSONALIZED_RECOMMENDATIONS,
      CHAT_TOOL_NAMES.SEARCH_STORE_HELP,
      CHAT_TOOL_NAMES.GET_MY_ORDERS,
      CHAT_TOOL_NAMES.GET_MY_WISHLIST,
      CHAT_TOOL_NAMES.GET_MY_CART,
    ]);
    for (const tool of CHAT_TOOLS) {
      expect(tool.type).toBe("function");
      expect(tool.function.description.length).toBeGreaterThan(20);
      expect(tool.function.parameters.type).toBe("object");
    }
  });

  it("parses query_catalog arguments safely with bounds and enum validation", () => {
    expect(
      parseQueryCatalogArgs({
        query: "  FKA twigs  ",
        sortBy: "price_asc",
        format: "vinyl",
        edition: "colored",
        isImported: true,
        onSale: false,
        inStockOnly: true,
        minPrice: 150.5,
        maxPrice: 250,
        limit: 99,
      }),
    ).toEqual({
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
    });

    expect(
      parseQueryCatalogArgs({
        query: "   ",
        sortBy: "invalid",
        format: "mp3",
        maxPrice: -10,
      }),
    ).toEqual({
      query: undefined,
      filter: {},
      limit: 4,
    });
  });

  it("parses recommendation and help arguments with defaults and fallbacks", () => {
    expect(parseRecommendationsArgs({ genreOrMood: "jazz", limit: 10 })).toEqual(
      {
        genreOrMood: "jazz",
        limit: 6,
      },
    );
    expect(parseSearchHelpArgs({}, "Qual o prazo de entrega?")).toEqual({
      query: "Qual o prazo de entrega?",
    });
  });

  it("formats catalog and recommendation tool results with stockQuantity and releaseDate", () => {
    const blonde = makeProduct({
      id: "prod-blonde",
      title: "Blonde",
      artist: { id: "art-frank", name: "Frank Ocean", slug: "frank-ocean" },
      price: "266.90",
      stockQuantity: 11,
      releaseDate: "2016-08-20",
    });
    const outOfStockNoDate = makeProduct({
      id: "prod-oos",
      title: "Rare Pressing",
      stockQuantity: 0,
      inStock: false,
      releaseDate: null,
    });

    const catalogJson = JSON.parse(
      formatCatalogToolResult({
        products: [blonde, outOfStockNoDate],
      }),
    ) as {
      totalReturned: number;
      products: Array<{
        title: string;
        priceBrl: string;
        stockQuantity: number;
        inStock: boolean;
        releaseDate?: string;
      }>;
    };

    expect(catalogJson.totalReturned).toBe(2);
    expect(catalogJson.products[0]).toMatchObject({
      title: "Blonde",
      priceBrl: "R$ 266,90",
      stockQuantity: 11,
      inStock: true,
      releaseDate: "2016-08-20",
    });
    expect(catalogJson.products[1]).toMatchObject({
      title: "Rare Pressing",
      stockQuantity: 0,
      inStock: false,
    });
    expect(catalogJson.products[1]).not.toHaveProperty("releaseDate");

    const recsJson = JSON.parse(
      formatRecommendationsToolResult({
        products: [blonde],
        userContext: null,
      }),
    ) as { products: Array<{ stockQuantity: number; releaseDate?: string }> };
    expect(recsJson.products[0]).toMatchObject({
      stockQuantity: 11,
      releaseDate: "2016-08-20",
    });
  });

  it("adds semantic fallback note when vector fallback was used", () => {
    const semanticPayload = JSON.parse(
      formatCatalogToolResult({
        products: [makeProduct()],
        query: "Abbey Road Beatles",
        usedVectorFallback: true,
      }),
    ) as {
      matchedBySemanticSimilarity?: boolean;
      note?: string;
    };

    expect(semanticPayload.matchedBySemanticSimilarity).toBe(true);
    expect(semanticPayload.note).toContain("aproximações semânticas");
  });

  it("formats orders, wishlist, and cart tool results clearly", () => {
    const ordersJson = JSON.parse(
      formatOrdersToolResult([
        {
          id: "12345678-aaaa-bbbb-cccc-1234567890ab",
          status: "shipped",
          total: "199.90",
          createdAt: "2026-11-20T12:00:00.000Z",
          items: [
            {
              productId: "prod-1",
              title: "BEST",
              artistName: "Akina Nakamori",
              genre: null,
              quantity: 1,
            },
          ],
        },
      ]),
    ) as {
      totalOrders: number;
      orders: Array<{ code: string; status: string; totalBrl: string }>;
    };

    expect(ordersJson.totalOrders).toBe(1);
    expect(ordersJson.orders[0]).toMatchObject({
      code: "#12345678",
      status: "Enviado para entrega",
      totalBrl: "R$ 199,90",
    });

    const wishlistJson = JSON.parse(
      formatWishlistToolResult({
        wishlist: [
          {
            productId: "prod-1",
            title: "BEST",
            artistName: "Akina Nakamori",
            genre: null,
          },
        ],
        hydratedProducts: [makeProduct()],
      }),
    ) as {
      totalItems: number;
      items: Array<{
        priceBrl: string;
        stockQuantity: number;
        releaseDate?: string;
      }>;
    };

    expect(wishlistJson.totalItems).toBe(1);
    expect(wishlistJson.items[0]).toMatchObject({
      priceBrl: "R$ 184,90",
      stockQuantity: 8,
      releaseDate: "1986-04-01",
    });

    const cartJson = JSON.parse(
      formatCartToolResult({
        cart: [
          {
            productId: "prod-1",
            title: "BEST",
            artistName: "Akina Nakamori",
            genre: null,
            quantity: 2,
            price: "184.90",
          },
        ],
        hydratedProducts: [makeProduct()],
      }),
    ) as {
      totalItems: number;
      subtotalBrl: string;
      items: Array<{ stockQuantity?: number; releaseDate?: string }>;
    };

    expect(cartJson.totalItems).toBe(2);
    expect(cartJson.subtotalBrl).toBe("R$ 369,80");
    expect(cartJson.items[0]).toMatchObject({
      inStock: true,
      stockQuantity: 8,
    });

    const unhydratedCartJson = JSON.parse(
      formatCartToolResult({
        cart: [
          {
            productId: "prod-missing",
            title: "Missing LP",
            artistName: "Unknown",
            genre: null,
            quantity: 1,
            price: "199.90",
          },
        ],
        hydratedProducts: [],
      }),
    ) as { items: Array<Record<string, unknown>> };
    expect(unhydratedCartJson.items[0]).not.toHaveProperty("inStock");
  });

  it("returns Portuguese activity labels for tool calls", () => {
    expect(getToolActivityLabel(CHAT_TOOL_NAMES.QUERY_CATALOG).active).toContain(
      "catálogo",
    );
    expect(getToolActivityLabel(CHAT_TOOL_NAMES.GET_MY_CART).active).toContain(
      "carrinho",
    );
  });
});
