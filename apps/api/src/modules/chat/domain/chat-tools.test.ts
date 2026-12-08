import { describe, expect, it } from "vitest";

import {
  CHAT_TOOL_NAMES,
  formatCartToolResult,
  formatCatalogToolResult,
  formatOrdersToolResult,
  formatRecommendationsToolResult,
  formatValidationErrorToolResult,
  formatWishlistToolResult,
  getToolActivityLabel,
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
  it("formats catalog and recommendation tool results clearly", () => {
    const blonde = makeProduct({
      id: "prod-blonde",
      title: "Blonde",
      artist: { id: "art-frank", name: "Frank Ocean", slug: "frank-ocean" },
      price: "266.90",
      stockQuantity: 11,
      releaseDate: "2016-08-20",
    });

    const catalogJson = JSON.parse(
      formatCatalogToolResult({
        products: [blonde],
        query: "Frank Ocean",
        usedVectorFallback: true,
      }),
    ) as {
      totalReturned: number;
      matchedBySemanticSimilarity: boolean;
      products: Array<{ title: string; priceBrl: string }>;
    };

    expect(catalogJson.totalReturned).toBe(1);
    expect(catalogJson.matchedBySemanticSimilarity).toBe(true);
    expect(catalogJson.products[0]).toMatchObject({
      title: "Blonde",
      priceBrl: "R$ 266,90",
    });

    const recsJson = JSON.parse(
      formatRecommendationsToolResult({
        products: [blonde],
        userContext: null,
        requestedGenreOrMood: "Jazz",
        matchedGenreOrMood: false,
      }),
    ) as { matchedGenreOrMood: boolean; note: string };

    expect(recsJson.matchedGenreOrMood).toBe(false);
    expect(recsJson.note).toContain("Jazz");

    const validationError = JSON.parse(
      formatValidationErrorToolResult(CHAT_TOOL_NAMES.QUERY_CATALOG, [
        "format inválido",
      ]),
    ) as { error: string; issues: string[] };
    expect(validationError.error).toContain("query_catalog");
    expect(validationError.issues).toEqual(["format inválido"]);
  });

  it("formats orders, wishlist, cart, and activity labels", () => {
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
    ) as { totalOrders: number; orders: Array<{ code: string; status: string }> };

    expect(ordersJson.totalOrders).toBe(1);
    expect(ordersJson.orders[0]).toMatchObject({
      code: "#12345678",
      status: "Enviado para entrega",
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
    ) as { totalItems: number; items: Array<{ priceBrl: string }> };
    expect(wishlistJson.totalItems).toBe(1);
    expect(wishlistJson.items[0]?.priceBrl).toBe("R$ 184,90");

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
    ) as { totalItems: number; subtotalBrl: string };
    expect(cartJson.totalItems).toBe(2);
    expect(cartJson.subtotalBrl).toBe("R$ 369,80");

    expect(getToolActivityLabel(CHAT_TOOL_NAMES.QUERY_CATALOG).active).toContain(
      "catálogo",
    );
  });
});
