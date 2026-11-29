import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@spinova/database";
import { asDrizzleMock } from "../../../../test-utils/drizzle-mocks.ts";
import { DrizzleAddressRepository } from "./drizzle-address.repository.ts";

vi.mock("@spinova/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@spinova/database")>();
  return {
    ...actual,
    db: {
      select: vi.fn(),
      insert: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };
});

describe("DrizzleAddressRepository", () => {
  let repository: DrizzleAddressRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    repository = new DrizzleAddressRepository();
  });

  const createMockSelect = (resolvedValue: unknown[]) => ({
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(resolvedValue),
  });

  describe("findByUserId", () => {
    it("returns address when found", async () => {
      const mockAddress = {
        id: "addr-1",
        userId: "user-1",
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

      vi.mocked(db.select).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.select>>(
          createMockSelect([mockAddress]),
        ),
      );

      const result = await repository.findByUserId("user-1");
      expect(result).toEqual(mockAddress);
      expect(db.select).toHaveBeenCalled();
    });

    it("returns null when no address exists for user", async () => {
      vi.mocked(db.select).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.select>>(createMockSelect([])),
      );

      const result = await repository.findByUserId("user-1");
      expect(result).toBeNull();
    });
  });

  describe("create", () => {
    const createMockInsert = (result: unknown[]) => ({
      values: vi.fn().mockReturnThis(),
      onConflictDoNothing: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(result),
    });

    it("creates the user's address atomically", async () => {
      const newAddr = {
        id: "addr-new",
        userId: "user-1",
        label: "Casa",
        street: "Rua 1",
        number: "10",
        complement: null,
        neighborhood: null,
        city: "SP",
        state: "SP",
        zipCode: "01001-000",
        country: "BR",
      };

      const insertChain = createMockInsert([newAddr]);
      vi.mocked(db.insert).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.insert>>(insertChain),
      );

      const result = await repository.create("user-1", {
        label: "Casa",
        street: "Rua 1",
        number: "10",
        city: "SP",
        state: "SP",
        zipCode: "01001-000",
      });

      expect(result).toEqual({ kind: "created", address: newAddr });
      expect(db.insert).toHaveBeenCalledTimes(1);
      expect(insertChain.onConflictDoNothing).toHaveBeenCalled();
    });

    it("returns already-exists on userId unique conflict", async () => {
      const insertChain = createMockInsert([]);
      vi.mocked(db.insert).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.insert>>(insertChain),
      );

      const result = await repository.create("user-1", {
        label: "Trabalho",
        street: "Rua 2",
        number: "20",
        city: "SP",
        state: "SP",
        zipCode: "01002-000",
      });

      expect(result).toEqual({ kind: "already-exists" });
    });
  });

  describe("update", () => {
    it("updates and returns the user's address", async () => {
      const updated = {
        id: "addr-1",
        userId: "user-1",
        label: "Trabalho",
        street: "Rua 1",
        number: "10",
        complement: null,
        neighborhood: null,
        city: "SP",
        state: "SP",
        zipCode: "01001-000",
        country: "BR",
      };
      const updateChain = {
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        returning: vi.fn().mockResolvedValue([updated]),
      };
      vi.mocked(db.update).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.update>>(updateChain),
      );

      const result = await repository.update("user-1", { label: "Trabalho" });
      expect(result).toEqual(updated);
    });

    it("returns null if update matches no rows", async () => {
      const updateChain = {
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        returning: vi.fn().mockResolvedValue([]),
      };
      vi.mocked(db.update).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.update>>(updateChain),
      );

      const result = await repository.update("user-1", { label: "Trabalho" });
      expect(result).toBeNull();
    });
  });

  describe("delete", () => {
    it("executes db.delete and returns deleted", async () => {
      const mockDeleteChain = {
        where: vi.fn().mockResolvedValue(undefined),
      };
      vi.mocked(db.delete).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.delete>>(mockDeleteChain),
      );

      const result = await repository.delete("user-1");
      expect(result).toEqual({ kind: "deleted" });
      expect(db.delete).toHaveBeenCalled();
      expect(mockDeleteChain.where).toHaveBeenCalled();
    });

    it("returns has-orders on foreign key violation (23503)", async () => {
      const fkError = Object.assign(new Error("fk violation"), {
        cause: { code: "23503" },
      });
      const mockDeleteChain = {
        where: vi.fn().mockRejectedValue(fkError),
      };
      vi.mocked(db.delete).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.delete>>(mockDeleteChain),
      );

      const result = await repository.delete("user-1");
      expect(result).toEqual({ kind: "has-orders" });
    });

    it("rethrows unexpected database errors", async () => {
      const dbError = new Error("connection lost");
      const mockDeleteChain = {
        where: vi.fn().mockRejectedValue(dbError),
      };
      vi.mocked(db.delete).mockReturnValue(
        asDrizzleMock<ReturnType<typeof db.delete>>(mockDeleteChain),
      );

      await expect(repository.delete("user-1")).rejects.toThrow(
        "connection lost",
      );
    });
  });
});
