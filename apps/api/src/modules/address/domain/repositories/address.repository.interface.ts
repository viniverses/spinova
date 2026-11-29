import type {
  Address,
  CreateAddressData,
  UpdateAddressData,
} from "../address.types.ts";

export type CreateAddressResult =
  | { kind: "created"; address: Address }
  | { kind: "already-exists" };

export type DeleteAddressResult =
  | { kind: "deleted" }
  | { kind: "has-orders" };

export interface IAddressRepository {
  findByUserId(userId: string): Promise<Address | null>;
  create(userId: string, data: CreateAddressData): Promise<CreateAddressResult>;
  update(userId: string, data: UpdateAddressData): Promise<Address | null>;
  delete(userId: string): Promise<DeleteAddressResult>;
}
