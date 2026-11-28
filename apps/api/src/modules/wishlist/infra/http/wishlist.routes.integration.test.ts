import { auth } from "@spinova/auth";
import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import { ProductNotFoundError } from "../../domain/wishlist.errors.ts";
import type { WishlistItemDto } from "./wishlist.schemas.ts";
import {
  createWishlistRoutes,
  type WishlistRoutesDependencies,
} from "./wishlist.routes.ts";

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

const createWishlistUseCaseMocks = (
  overrides: Partial<WishlistRoutesDependencies> = {},
): WishlistRoutesDependencies => ({
  getWishlist: { execute: vi.fn() },
  addToWishlist: { execute: vi.fn() },
  removeFromWishlist: { execute: vi.fn() },
  ...overrides,
});

describe("Wishlist Routes Integration (Dependency Injection)", () => {
  it("injects mock wishlist use-case and handles GET /wishlist", async () => {
    mockAuthenticatedSession();

    const mockWishlist: WishlistItemDto[] = [];
    const deps = createWishlistUseCaseMocks({
      getWishlist: { execute: vi.fn().mockResolvedValue(mockWishlist) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createWishlistRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/wishlist", {
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toEqual({ data: mockWishlist });
    expect(deps.getWishlist.execute).toHaveBeenCalledWith({
      userId: "user-123",
    });
  });

  it("returns 201 when adding a product to the wishlist", async () => {
    mockAuthenticatedSession();

    const productId = "00000000-0000-0000-0000-000000000001";
    const createdEntry = {
      id: "w0000000-0000-0000-0000-000000000001",
      productId,
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const deps = createWishlistUseCaseMocks({
      addToWishlist: { execute: vi.fn().mockResolvedValue(createdEntry) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createWishlistRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/wishlist/${productId}`, {
        method: "POST",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ data: createdEntry });
    expect(deps.addToWishlist.execute).toHaveBeenCalledWith({
      userId: "user-123",
      productId,
    });
  });

  it("returns 204 with no body when removing a product from the wishlist", async () => {
    mockAuthenticatedSession();

    const productId = "00000000-0000-0000-0000-000000000001";
    const deps = createWishlistUseCaseMocks({
      removeFromWishlist: { execute: vi.fn().mockResolvedValue(undefined) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createWishlistRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/wishlist/${productId}`, {
        method: "DELETE",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(deps.removeFromWishlist.execute).toHaveBeenCalledWith({
      userId: "user-123",
      productId,
    });
  });

  it("returns 404 when adding a product that does not exist", async () => {
    mockAuthenticatedSession();

    const productId = "00000000-0000-0000-0000-000000000001";
    const deps = createWishlistUseCaseMocks({
      addToWishlist: {
        execute: vi.fn().mockRejectedValue(new ProductNotFoundError(productId)),
      },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createWishlistRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/wishlist/${productId}`, {
        method: "POST",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "PRODUCT_NOT_FOUND",
        message: "Product not found.",
        details: { productId },
      },
    });
    expect(deps.addToWishlist.execute).toHaveBeenCalledWith({
      userId: "user-123",
      productId,
    });
  });
});
