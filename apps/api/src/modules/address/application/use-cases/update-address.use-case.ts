import { AddressNotFoundError } from "../../domain/address.errors.ts";
import type { Address, UpdateAddressData } from "../../domain/address.types.ts";
import type { IAddressRepository } from "../../domain/repositories/address.repository.interface.ts";

export type UpdateAddressInput = {
  userId: string;
  data: UpdateAddressData;
};

export interface UpdateAddress {
  execute(input: UpdateAddressInput): Promise<Address>;
}

export class UpdateAddressUseCase implements UpdateAddress {
  constructor(private readonly addressRepository: IAddressRepository) {}

  async execute(input: UpdateAddressInput): Promise<Address> {
    const updated = await this.addressRepository.update(
      input.userId,
      input.data,
    );
    if (!updated) {
      throw new AddressNotFoundError();
    }

    return updated;
  }
}
