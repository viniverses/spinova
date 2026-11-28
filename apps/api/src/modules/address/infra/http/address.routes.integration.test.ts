import { auth } from "@spinova/auth";
import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import {
  AddressHasOrdersError,
  AddressNotFoundError,
} from "../../domain/address.errors.ts";
import {
  createAddressRoutes,
  type AddressRoutesDependencies,
} from "./address.routes.ts";
import type { AddressDto } from "./address.schemas.ts";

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

const createAddressUseCaseMocks = (
  overrides: Partial<AddressRoutesDependencies> = {},
): AddressRoutesDependencies => ({
  listAddresses: { execute: vi.fn() },
  getDefaultAddress: { execute: vi.fn() },
  createAddress: { execute: vi.fn() },
  updateAddress: { execute: vi.fn() },
  deleteAddress: { execute: vi.fn() },
  ...overrides,
});

describe("Address Routes Integration (Dependency Injection)", () => {
  it("injects mock address use-case and handles GET /addresses", async () => {
    mockAuthenticatedSession();

    const mockAddresses: AddressDto[] = [
      {
        id: "a0000000-0000-0000-0000-000000000001",
        label: "Casa",
        street: "Rua Exemplo",
        number: "123",
        complement: null,
        neighborhood: null,
        city: "São Paulo",
        state: "SP",
        zipCode: "01001-000",
        country: "BR",
        isDefault: true,
      },
    ];

    const deps = createAddressUseCaseMocks({
      listAddresses: { execute: vi.fn().mockResolvedValue(mockAddresses) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/addresses", {
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toEqual({ data: mockAddresses });
    expect(deps.listAddresses.execute).toHaveBeenCalledWith({
      userId: "user-123",
    });
  });

  it("injects mock address use-case and handles DELETE /addresses/:addressId", async () => {
    mockAuthenticatedSession();

    const targetAddressId = "a0000000-0000-0000-0000-000000000001";
    const deps = createAddressUseCaseMocks({
      deleteAddress: { execute: vi.fn().mockResolvedValue(undefined) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/addresses/${targetAddressId}`, {
        method: "DELETE",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(deps.deleteAddress.execute).toHaveBeenCalledWith({
      userId: "user-123",
      addressId: targetAddressId,
    });
  });

  it("maps AddressHasOrdersError to 409 Conflict", async () => {
    mockAuthenticatedSession();

    const addressId = "a0000000-0000-0000-0000-000000000001";
    const deps = createAddressUseCaseMocks({
      deleteAddress: {
        execute: vi.fn().mockRejectedValue(new AddressHasOrdersError(addressId)),
      },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/addresses/${addressId}`, {
        method: "DELETE",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "ADDRESS_HAS_ORDERS",
        message: "Cannot delete address linked to orders.",
        details: { addressId },
      },
    });
  });

  it("maps address errors in the address HTTP adapter", async () => {
    mockAuthenticatedSession();

    const addressId = "a0000000-0000-0000-0000-000000000001";
    const deps = createAddressUseCaseMocks({
      deleteAddress: {
        execute: vi.fn().mockRejectedValue(new AddressNotFoundError(addressId)),
      },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/addresses/${addressId}`, {
        method: "DELETE",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "ADDRESS_NOT_FOUND",
        message: "Address not found.",
        details: { addressId },
      },
    });
  });

  it("rejects PATCH /addresses/:addressId with an empty body", async () => {
    mockAuthenticatedSession();

    const addressId = "a0000000-0000-0000-0000-000000000001";
    const deps = createAddressUseCaseMocks();
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/addresses/${addressId}`, {
        method: "PATCH",
        headers: {
          authorization: "Bearer valid-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({}),
      }),
    );

    expect(response.status).toBe(422);
    const json = await response.json();
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(deps.updateAddress.execute).not.toHaveBeenCalled();
  });

  it("allows PATCH /addresses/:addressId with at least one field", async () => {
    mockAuthenticatedSession();

    const addressId = "a0000000-0000-0000-0000-000000000001";
    const updatedAddress: AddressDto = {
      id: addressId,
      label: "Trabalho",
      street: "Rua Exemplo",
      number: "123",
      complement: null,
      neighborhood: null,
      city: "São Paulo",
      state: "SP",
      zipCode: "01001-000",
      country: "BR",
      isDefault: true,
    };

    const deps = createAddressUseCaseMocks({
      updateAddress: { execute: vi.fn().mockResolvedValue(updatedAddress) },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request(`http://localhost/addresses/${addressId}`, {
        method: "PATCH",
        headers: {
          authorization: "Bearer valid-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ label: "Trabalho" }),
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: updatedAddress });
    expect(deps.updateAddress.execute).toHaveBeenCalledWith({
      userId: "user-123",
      addressId,
      data: { label: "Trabalho" },
    });
  });
});
