import { AddressAlreadyExistsError } from "../../domain/address.errors.ts";
import type { Address, CreateAddressData } from "../../domain/address.types.ts";
import type { IAddressRepository } from "../../domain/repositories/address.repository.interface.ts";

export type CreateAddressInput = {
  userId: string;
  data: CreateAddressData;
};

export interface CreateAddress {
  execute(input: CreateAddressInput): Promise<Address>;
}

export class CreateAddressUseCase implements CreateAddress {
  constructor(private readonly addressRepository: IAddressRepository) {}

  async execute(input: CreateAddressInput): Promise<Address> {
    const result = await this.addressRepository.create(
      input.userId,
      input.data,
    );

    if (result.kind === "already-exists") {
      throw new AddressAlreadyExistsError();
    }

    return result.address;
  }
}
