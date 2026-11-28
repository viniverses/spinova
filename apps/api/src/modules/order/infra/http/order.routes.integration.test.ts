import { auth } from "@spinova/auth";
import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import { Money } from "../../../../shared/value-objects/money.ts";
import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import { Order } from "../../domain/entities/order.entity.ts";
import { OrderNotFoundError } from "../../domain/order.errors.ts";
import {
  createOrderRoutes,
  type OrderRoutesDependencies,
} from "./order.routes.ts";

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

const createOrderUseCaseMocks = (
  overrides: Partial<OrderRoutesDependencies> = {},
): OrderRoutesDependencies => ({
  listOrders: { execute: vi.fn() },
  findOrderById: { execute: vi.fn() },
  ...overrides,
});

describe("Order Routes Integration (Dependency Injection)", () => {
  it("injects mock order use-case and handles GET /orders/:id", async () => {
    mockAuthenticatedSession();

    const orderId = "a0000000-0000-0000-0000-000000000001";
    const addressId = "b0000000-0000-0000-0000-000000000001";
    const mockOrder = new Order({
      id: orderId,
      userId: "user-123",
      status: "pending" as const,
      currency: "BRL" as const,
      total: Money.fromDecimal("100.00"),
      addressId,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      items: [],
      address: {
        id: addressId,
        label: "Casa",
        street: "Rua das Flores",
        number: "123",
        complement: null,
        neighborhood: null,
        city: "São Paulo",
        state: "SP",
        zipCode: "01001-000",
        country: "BR",
      },
    });

    const deps = createOrderUseCaseMocks({
      findOrderById: { execute: vi.fn().mockResolvedValue(mockOrder) },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createOrderRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/orders/${orderId}`, {
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.data.id).toBe(orderId);
    expect(json.data.status).toBe("pending");
    expect(json.data.total).toBe("100.00");
    expect(json.data.address.label).toBe("Casa");
    expect(deps.findOrderById.execute).toHaveBeenCalledWith({
      userId: "user-123",
      orderId,
    });
  });

  it("maps order errors in the order HTTP adapter", async () => {
    mockAuthenticatedSession();

    const orderId = "a0000000-0000-0000-0000-000000000001";
    const deps = createOrderUseCaseMocks({
      findOrderById: {
        execute: vi.fn().mockRejectedValue(new OrderNotFoundError(orderId)),
      },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createOrderRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/orders/${orderId}`, {
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "ORDER_NOT_FOUND",
        message: "Order not found.",
        details: { orderId },
      },
    });
  });
});
