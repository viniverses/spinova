import {
  AddressHasOrdersError,
  AddressNotFoundError,
} from "../../domain/address.errors.ts";
import type { IAddressRepository } from "../../domain/repositories/address.repository.interface.ts";
import type { AddressOrderLookup } from "../ports/address-order-lookup.interface.ts";

export type DeleteAddressInput = {
  userId: string;
};

export interface DeleteAddress {
  execute(input: DeleteAddressInput): Promise<void>;
}

export class DeleteAddressUseCase implements DeleteAddress {
  constructor(
    private readonly addressRepository: IAddressRepository,
    private readonly addressOrderLookup: AddressOrderLookup,
  ) {}

  async execute(input: DeleteAddressInput): Promise<void> {
    const existing = await this.addressRepository.findByUserId(input.userId);
    if (!existing) {
      throw new AddressNotFoundError();
    }

    const hasOrders = await this.addressOrderLookup.hasOrdersByAddressId(
      existing.id,
    );
    if (hasOrders) {
      throw new AddressHasOrdersError(existing.id);
    }

    const result = await this.addressRepository.delete(input.userId);
    if (result.kind === "has-orders") {
      throw new AddressHasOrdersError(existing.id);
    }
  }
}
