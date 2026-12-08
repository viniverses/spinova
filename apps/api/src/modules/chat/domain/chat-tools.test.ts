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
  it("formats catalog and recommendation tool results with stockQuantity, releaseDate, and description", () => {
    const blonde = makeProduct({
      id: "prod-blonde",
      title: "Blonde",
      artist: { id: "art-frank", name: "Frank Ocean", slug: "frank-ocean" },
      price: "266.90",
      stockQuantity: 11,
      releaseDate: "2016-08-20",
      description: "  Edição especial em vinil 180g com encarte duplo.  ",
    });
    const outOfStockNoDate = makeProduct({
      id: "prod-oos",
      title: "Rare Pressing",
      stockQuantity: 0,
      inStock: false,
      releaseDate: null,
      description: null,
    });

    const catalogJson = JSON.parse(
      formatCatalogToolResult({
        products: [blonde, outOfStockNoDate],
        totalMatching: 12,
        hasMore: true,
        includedPriceTies: true,
      }),
    ) as {
      totalReturned: number;
      totalMatching: number;
      hasMore: boolean;
      includedPriceTies: boolean;
      note: string;
      products: Array<{
        title: string;
        priceBrl: string;
        stockQuantity: number;
        inStock: boolean;
        releaseDate?: string;
        description?: string;
      }>;
    };

    expect(catalogJson.totalReturned).toBe(2);
    expect(catalogJson.totalMatching).toBe(12);
    expect(catalogJson.hasMore).toBe(true);
    expect(catalogJson.includedPriceTies).toBe(true);
    expect(catalogJson.note).toContain("empate");
    expect(catalogJson.note).toContain("2 de 12");
    expect(catalogJson.products[0]).toMatchObject({
      title: "Blonde",
      priceBrl: "R$ 266,90",
      stockQuantity: 11,
      inStock: true,
      releaseDate: "2016-08-20",
      description: "Edição especial em vinil 180g com encarte duplo.",
    });
    expect(catalogJson.products[1]).toMatchObject({
      title: "Rare Pressing",
      stockQuantity: 0,
      inStock: false,
    });
    expect(catalogJson.products[1]).not.toHaveProperty("releaseDate");
    expect(catalogJson.products[1]).not.toHaveProperty("description");

    const recsJson = JSON.parse(
      formatRecommendationsToolResult({
        products: [blonde],
        userContext: null,
        requestedGenreOrMood: "Jazz",
        matchedGenreOrMood: false,
        usedCatalogFallback: true,
      }),
    ) as {
      requestedGenreOrMood: string;
      matchedGenreOrMood: boolean;
      note: string;
      products: Array<{ stockQuantity: number; releaseDate?: string }>;
    };
    expect(recsJson.requestedGenreOrMood).toBe("Jazz");
    expect(recsJson.matchedGenreOrMood).toBe(false);
    expect(recsJson.note).toContain('Não encontramos discos que correspondam diretamente a "Jazz"');
    expect(recsJson.products[0]).toMatchObject({
      stockQuantity: 11,
      releaseDate: "2016-08-20",
    });
  });

  it("adds semantic fallback note when vector fallback was used and formats validation errors", () => {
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

    const validationError = JSON.parse(
      formatValidationErrorToolResult(CHAT_TOOL_NAMES.QUERY_CATALOG, [
        "Parâmetro 'format' inválido.",
      ]),
    ) as { error: string; issues: string[]; hint: string };

    expect(validationError.error).toContain("query_catalog");
    expect(validationError.issues).toEqual(["Parâmetro 'format' inválido."]);
    expect(validationError.hint).toContain("Corrija");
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
