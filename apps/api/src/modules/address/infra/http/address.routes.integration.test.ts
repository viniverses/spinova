import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import { createAuthPlugin } from "../../../../http/plugins/better-auth.ts";
import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import {
  AddressAlreadyExistsError,
  AddressHasOrdersError,
  AddressNotFoundError,
} from "../../domain/address.errors.ts";
import {
  createAddressRoutes,
  type AddressRoutesDependencies,
} from "./address.routes.ts";
import type { AddressDto } from "./address.schemas.ts";

const createAddressUseCaseMocks = (
  overrides: Partial<AddressRoutesDependencies> = {},
): AddressRoutesDependencies => ({
  authPlugin: createAuthPlugin(async () => ({
    user: { id: "user-123" },
    session: { id: "sess-1", userId: "user-123" },
  })),
  getAddress: { execute: vi.fn() },
  createAddress: { execute: vi.fn() },
  updateAddress: { execute: vi.fn() },
  deleteAddress: { execute: vi.fn() },
  ...overrides,
});

describe("Address Routes Integration (Dependency Injection)", () => {
  it("injects mock address use-case and handles GET /address", async () => {
    const mockAddress: AddressDto = {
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
    };

    const deps = createAddressUseCaseMocks({
      getAddress: { execute: vi.fn().mockResolvedValue(mockAddress) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/address", {
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toEqual({ data: mockAddress });
    expect(deps.getAddress.execute).toHaveBeenCalledWith({
      userId: "user-123",
    });
  });

  it("injects mock address use-case and handles DELETE /address", async () => {
    const deps = createAddressUseCaseMocks({
      deleteAddress: { execute: vi.fn().mockResolvedValue(undefined) },
    });

    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/address", {
        method: "DELETE",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(deps.deleteAddress.execute).toHaveBeenCalledWith({
      userId: "user-123",
    });
  });

  it("maps AddressAlreadyExistsError on POST /address to 409 Conflict", async () => {
    const deps = createAddressUseCaseMocks({
      createAddress: {
        execute: vi.fn().mockRejectedValue(new AddressAlreadyExistsError()),
      },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/address", {
        method: "POST",
        headers: {
          authorization: "Bearer valid-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          label: "Casa",
          street: "Rua Exemplo",
          number: "123",
          city: "São Paulo",
          state: "SP",
          zipCode: "01001-000",
        }),
      }),
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "ADDRESS_ALREADY_EXISTS",
        message: "User already has a registered address.",
      },
    });
  });

  it("maps AddressHasOrdersError to 409 Conflict", async () => {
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
      new Request("http://localhost/address", {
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
    const deps = createAddressUseCaseMocks({
      deleteAddress: {
        execute: vi.fn().mockRejectedValue(new AddressNotFoundError()),
      },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/address", {
        method: "DELETE",
        headers: { authorization: "Bearer valid-token" },
      }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "ADDRESS_NOT_FOUND",
        message: "Address not found.",
      },
    });
  });

  it("rejects PATCH /address with an empty body", async () => {
    const deps = createAddressUseCaseMocks();
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/address", {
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

  it("allows PATCH /address with at least one field", async () => {
    const updatedAddress: AddressDto = {
      id: "a0000000-0000-0000-0000-000000000001",
      label: "Trabalho",
      street: "Rua Exemplo",
      number: "123",
      complement: null,
      neighborhood: null,
      city: "São Paulo",
      state: "SP",
      zipCode: "01001-000",
      country: "BR",
    };

    const deps = createAddressUseCaseMocks({
      updateAddress: { execute: vi.fn().mockResolvedValue(updatedAddress) },
    });
    const app = new Elysia({ normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(createAddressRoutes(deps));

    const response = await app.handle(
      new Request("http://localhost/address", {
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
      data: { label: "Trabalho" },
    });
  });
});
