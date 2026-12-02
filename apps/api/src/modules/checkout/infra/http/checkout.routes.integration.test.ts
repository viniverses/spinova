import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import { createAuthPlugin } from "../../../../http/plugins/better-auth.ts";
import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import type { CompletedOrderResult } from "../../application/ports/checkout-transaction.ts";
import type { CheckoutCart } from "../../application/use-cases/checkout-cart.use-case.ts";
import { InsufficientStockError } from "../../domain/checkout.errors.ts";
import { createCheckoutRoutes } from "./checkout.routes.ts";

const createTestAuthPlugin = () =>
  createAuthPlugin(async () => ({
    user: { id: "user-123" },
    session: { id: "sess-1", userId: "user-123" },
  }));

describe("Checkout Routes Integration (Dependency Injection)", () => {
  it("creates an order from the authenticated cart", async () => {
    const completed: CompletedOrderResult = {
      id: "c0000000-0000-0000-0000-000000000001",
      status: "pending",
      total: "200.00",
      currency: "BRL",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    };
    const checkoutCart: CheckoutCart = {
      execute: vi.fn().mockResolvedValue(completed),
    };

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(
        createCheckoutRoutes({
          authPlugin: createTestAuthPlugin(),
          checkoutCart,
        }),
      );

    const response = await app.handle(
      new Request("http://localhost/orders", {
        method: "POST",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(201);
    expect((await response.json()).data).toMatchObject({
      id: completed.id,
      total: completed.total,
      currency: completed.currency,
    });
    expect(checkoutCart.execute).toHaveBeenCalledWith({ userId: "user-123" });
  });

  it("maps checkout errors in the checkout HTTP adapter", async () => {
    const productId = "a0000000-0000-0000-0000-000000000001";
    const checkoutCart: CheckoutCart = {
      execute: vi.fn().mockRejectedValue(new InsufficientStockError(productId)),
    };
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(
        createCheckoutRoutes({
          authPlugin: createTestAuthPlugin(),
          checkoutCart,
        }),
      );

    const response = await app.handle(
      new Request("http://localhost/orders", {
        method: "POST",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "INSUFFICIENT_STOCK",
        message: "The requested quantity is not available.",
        details: { productId },
      },
    });
  });

  it("rate limits checkout requests per authenticated user", async () => {
    const completed: CompletedOrderResult = {
      id: "c0000000-0000-0000-0000-000000000001",
      status: "pending",
      total: "200.00",
      currency: "BRL",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    };
    const checkoutCart: CheckoutCart = {
      execute: vi.fn().mockResolvedValue(completed),
    };
    const authPlugin = createAuthPlugin(async ({ headers }) => {
      const userId = headers.get("x-test-user-id");
      if (!userId) return null;
      return { user: { id: userId }, session: { id: `sess-${userId}`, userId } };
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(
        createCheckoutRoutes({
          authPlugin,
          checkoutCart,
          rateLimitOptions: { max: 1, duration: 60_000 },
        }),
      );

    const req = (userId: string) =>
      app.handle(
        new Request("http://localhost/orders", {
          method: "POST",
          headers: { "x-test-user-id": userId },
        }),
      );

    expect((await req("user-A")).status).toBe(201);
    expect((await req("user-B")).status).toBe(201);

    const limited = await req("user-A");
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: { code: string } };
    expect(body.error.code).toBe("TOO_MANY_REQUESTS");
  });
});
