import { auth } from "@spinova/auth";
import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import { Money } from "../../../../shared/value-objects/money.ts";
import type { QuotedCart } from "../../application/cart-quote.ts";
import { CartItemNotFoundError } from "../../domain/cart.errors.ts";
import { createCartRoutes, type CartRoutesDependencies } from "./cart.routes.ts";

const mockAuthenticatedSession = () =>
  vi.spyOn(auth.api, "getSession").mockResolvedValue({
    user: {
      id: "user-123",
      email: "test@example.com",
      name: "Test User",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    session: {
      id: "sess-1",
      userId: "user-123",
      token: "tok-1",
      expiresAt: new Date(Date.now() + 100000),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });

const createCartUseCaseMocks = (
  overrides: Partial<CartRoutesDependencies> = {},
): CartRoutesDependencies => ({
  getCart: { execute: vi.fn() },
  addToCart: { execute: vi.fn() },
  updateCartQuantity: { execute: vi.fn() },
  ...overrides,
});

describe("Cart Routes Integration (Dependency Injection)", () => {
  it("returns the quoted catalog view after adding a product", async () => {
    mockAuthenticatedSession();

    const productId = "a0000000-0000-0000-0000-000000000001";
    const product = {
      id: productId,
      albumId: "album-1",
      title: "Album",
      artist: { id: "artist-1", name: "Artist", slug: "artist" },
      sku: "SKU-1",
      format: "vinyl" as const,
      edition: "standard" as const,
      price: "12.35",
      compareAtPrice: null,
      currency: "BRL" as const,
      stockQuantity: 5,
      inStock: true,
      isImported: false,
      genre: null,
      releaseDate: null,
      image: null,
    };
    const quotedCart: QuotedCart = {
      cart: {
        id: "cart-1",
        items: [{ id: "item-1", quantity: 1, product }],
      },
      quote: {
        subtotal: Money.fromDecimal("12.35"),
        shipping: Money.fromDecimal("15.00"),
        total: Money.fromDecimal("27.35"),
        currency: "BRL",
      },
      totalQuantity: 1,
    };

    const deps = createCartUseCaseMocks({
      addToCart: { execute: vi.fn().mockResolvedValue(undefined) },
      getCart: { execute: vi.fn().mockResolvedValue(quotedCart) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createCartRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/cart/items/${productId}`, {
        method: "POST",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: {
        id: "cart-1",
        items: [{ id: "item-1", quantity: 1, product }],
        subtotal: "12.35",
        shipping: "15.00",
        total: "27.35",
        totalQuantity: 1,
        currency: "BRL",
      },
    });
    expect(deps.addToCart.execute).toHaveBeenCalledExactlyOnceWith({
      userId: "user-123",
      productId,
    });
    expect(deps.getCart.execute).toHaveBeenCalledExactlyOnceWith({
      userId: "user-123",
    });
  });

  it("injects mock cart use-case and handles GET /cart", async () => {
    mockAuthenticatedSession();

    const emptyQuotedCart: QuotedCart = {
      cart: { id: null, items: [] },
      quote: {
        subtotal: Money.zero(),
        shipping: Money.zero(),
        total: Money.zero(),
        currency: "BRL",
      },
      totalQuantity: 0,
    };

    const deps = createCartUseCaseMocks({
      getCart: { execute: vi.fn().mockResolvedValue(emptyQuotedCart) },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createCartRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/cart", {
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toEqual({
      data: {
        id: null,
        items: [],
        subtotal: "0.00",
        shipping: "0.00",
        total: "0.00",
        totalQuantity: 0,
        currency: "BRL",
      },
    });
    expect(deps.getCart.execute).toHaveBeenCalledExactlyOnceWith({
      userId: "user-123",
    });
  });

  it("preserves CART_ITEM_NOT_FOUND when PATCH references a missing product", async () => {
    mockAuthenticatedSession();

    const productId = "a0000000-0000-0000-0000-000000000001";
    const deps = createCartUseCaseMocks({
      updateCartQuantity: {
        execute: vi.fn().mockRejectedValue(new CartItemNotFoundError(productId)),
      },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createCartRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/cart/items/${productId}`, {
        method: "PATCH",
        headers: {
          authorization: "Bearer valid-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ quantity: 2 }),
      }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "CART_ITEM_NOT_FOUND" },
    });
    expect(deps.updateCartQuantity.execute).toHaveBeenCalledWith({
      userId: "user-123",
      productId,
      quantity: 2,
    });
    expect(deps.getCart.execute).not.toHaveBeenCalled();
  });
});
