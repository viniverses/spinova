import { describe, expect, it, vi } from "vitest";

import type { DatabaseTransaction } from "../../../../database/transaction.ts";
import { asDrizzleMock } from "../../../../test-utils/drizzle-mocks.ts";
import { DrizzleDeliveryAddressReader } from "./drizzle-delivery-address.reader.ts";

describe("DrizzleDeliveryAddressReader", () => {
  const createMockTx = (rows: unknown[]) => {
    const chain = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(rows),
    };
    return {
      select: vi.fn().mockReturnValue(chain),
      chain,
    };
  };

  it("returns the user's delivery address snapshot", async () => {
    const mockTx = createMockTx([
      {
        id: "addr-1",
        userId: "user-1",
        label: "Casa",
        street: "Rua Exemplo",
        number: "123",
        complement: "Apto 4",
        neighborhood: "Centro",
        city: "São Paulo",
        state: "SP",
        zipCode: "01001-000",
        country: "BR",
      },
    ]);

    const reader = new DrizzleDeliveryAddressReader(
      asDrizzleMock<DatabaseTransaction>(mockTx),
    );
    const result = await reader.getDeliveryAddress("user-1");

    expect(result).toEqual({
      id: "addr-1",
      label: "Casa",
      street: "Rua Exemplo",
      number: "123",
      complement: "Apto 4",
      neighborhood: "Centro",
      city: "São Paulo",
      state: "SP",
      zipCode: "01001-000",
      country: "BR",
    });
    expect(mockTx.chain.where).toHaveBeenCalledTimes(1);
    expect(mockTx.chain.limit).toHaveBeenCalledWith(1);
  });

  it("returns null when the user has no default address", async () => {
    const mockTx = createMockTx([]);

    const reader = new DrizzleDeliveryAddressReader(
      asDrizzleMock<DatabaseTransaction>(mockTx),
    );
    const result = await reader.getDeliveryAddress("user-1");

    expect(result).toBeNull();
  });
});
