import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import { ProductNotFoundError } from "../../domain/product.errors.ts";
import {
  createProductRoutes,
  type ProductRoutesDependencies,
} from "./product.routes.ts";

const createProductUseCaseMocks = (
  overrides: Partial<ProductRoutesDependencies> = {},
): ProductRoutesDependencies => ({
  listProducts: { execute: vi.fn() },
  findProductById: { execute: vi.fn() },
  ...overrides,
});

describe("Product Routes Integration (Dependency Injection)", () => {
  it("injects mock product use-case and handles GET /products", async () => {
    const mockListResult = {
      items: [
        {
          id: "prod-1",
          albumId: "album-1",
          title: "Test Vinyl",
          artist: { id: "art-1", name: "Artist", slug: "artist" },
          sku: "SKU-1",
          format: "vinyl" as const,
          edition: "standard" as const,
          price: "100.00",
          compareAtPrice: null,
          currency: "BRL" as const,
          stockQuantity: 5,
          inStock: true,
          isImported: false,
          genre: "Rock",
          releaseDate: "2024-01-01",
          image: null,
        },
      ],
      pagination: {
        page: 1,
        pageSize: 20,
        totalItems: 1,
        totalPages: 1,
      },
    };

    const deps = createProductUseCaseMocks({
      listProducts: { execute: vi.fn().mockResolvedValue(mockListResult) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createProductRoutes(deps));

    const response = await app.handle(new Request("http://localhost/products"));

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toEqual({
      data: mockListResult.items,
      pagination: mockListResult.pagination,
    });
    expect(deps.listProducts.execute).toHaveBeenCalled();
  });

  it("handles GET /products/:id when product exists", async () => {
    const productId = "550e8400-e29b-41d4-a716-446655440000";
    const mockProduct = {
      id: productId,
      albumId: "album-1",
      title: "Test Vinyl",
      artist: { id: "art-1", name: "Artist", slug: "artist" },
      sku: "SKU-1",
      format: "vinyl" as const,
      edition: "standard" as const,
      price: "100.00",
      compareAtPrice: null,
      currency: "BRL" as const,
      stockQuantity: 5,
      inStock: true,
      isImported: false,
      genre: "Rock",
      releaseDate: "2024-01-01",
      image: null,
      images: [],
      description: "Album description",
      tags: ["rock", "vinyl"],
      categories: [],
      rating: { average: 4.5, count: 10 },
      unitsSold: 25,
      createdAt: "2024-01-01T00:00:00.000Z",
    };

    const deps = createProductUseCaseMocks({
      findProductById: { execute: vi.fn().mockResolvedValue(mockProduct) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createProductRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/products/${productId}`),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toEqual({ data: mockProduct });
    expect(deps.findProductById.execute).toHaveBeenCalledWith({
      id: productId,
    });
  });

  it("returns 404 when product is not found", async () => {
    const missingProductId = "550e8400-e29b-41d4-a716-446655440001";
    const deps = createProductUseCaseMocks({
      findProductById: {
        execute: vi
          .fn()
          .mockRejectedValue(new ProductNotFoundError(missingProductId)),
      },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createProductRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/products/${missingProductId}`),
    );

    expect(response.status).toBe(404);
    const json = await response.json();
    expect(json.error.code).toBe("PRODUCT_NOT_FOUND");
    expect(deps.findProductById.execute).toHaveBeenCalledWith({
      id: missingProductId,
    });
  });

  it("returns 422 when product id is not a valid UUID", async () => {
    const deps = createProductUseCaseMocks();

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createProductRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/products/not-a-uuid"),
    );

    expect(response.status).toBe(422);
    const json = await response.json();
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(deps.findProductById.execute).not.toHaveBeenCalled();
  });

  it("returns 429 when exceeding the public rate limit", async () => {
    const deps = createProductUseCaseMocks({
      listProducts: {
        execute: vi.fn().mockResolvedValue({
          items: [],
          pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
        }),
      },
      rateLimitOptions: { max: 1, duration: 60_000 },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createProductRoutes(deps));

    expect(
      (await app.handle(new Request("http://localhost/products"))).status,
    ).toBe(200);

    const limited = await app.handle(new Request("http://localhost/products"));
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: { code: string } };
    expect(body.error.code).toBe("TOO_MANY_REQUESTS");
  });
});
