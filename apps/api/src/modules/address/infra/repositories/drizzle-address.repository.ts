import { addresses, db } from "@spinova/database";
import { eq } from "@spinova/database/query";

import type {
  Address,
  CreateAddressData,
  UpdateAddressData,
} from "../../domain/address.types.ts";
import type {
  CreateAddressResult,
  DeleteAddressResult,
  IAddressRepository,
} from "../../domain/repositories/address.repository.interface.ts";

const PG_FOREIGN_KEY_VIOLATION = "23503";

const isForeignKeyViolation = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const pgError = error as { code?: unknown; cause?: { code?: unknown } };
  return (
    pgError.code === PG_FOREIGN_KEY_VIOLATION ||
    pgError.cause?.code === PG_FOREIGN_KEY_VIOLATION
  );
};

export class DrizzleAddressRepository implements IAddressRepository {
  async findByUserId(userId: string): Promise<Address | null> {
    const [address] = await db
      .select()
      .from(addresses)
      .where(eq(addresses.userId, userId))
      .limit(1);

    return address ?? null;
  }

  async create(
    userId: string,
    data: CreateAddressData,
  ): Promise<CreateAddressResult> {
    const [newAddress] = await db
      .insert(addresses)
      .values({
        userId,
        label: data.label,
        street: data.street,
        number: data.number,
        complement: data.complement,
        neighborhood: data.neighborhood,
        city: data.city,
        state: data.state,
        zipCode: data.zipCode,
        country: data.country ?? "BR",
      })
      .onConflictDoNothing({
        target: addresses.userId,
      })
      .returning();

    if (!newAddress) {
      return { kind: "already-exists" };
    }

    return { kind: "created", address: newAddress };
  }

  async update(
    userId: string,
    data: UpdateAddressData,
  ): Promise<Address | null> {
    const [updatedAddress] = await db
      .update(addresses)
      .set({
        label: data.label,
        street: data.street,
        number: data.number,
        complement: data.complement,
        neighborhood: data.neighborhood,
        city: data.city,
        state: data.state,
        zipCode: data.zipCode,
        country: data.country,
      })
      .where(eq(addresses.userId, userId))
      .returning();

    return updatedAddress ?? null;
  }

  async delete(userId: string): Promise<DeleteAddressResult> {
    try {
      await db.delete(addresses).where(eq(addresses.userId, userId));
      return { kind: "deleted" };
    } catch (error: unknown) {
      if (isForeignKeyViolation(error)) {
        return { kind: "has-orders" };
      }
      throw error;
    }
  }
}
