import { AddressNotFoundError } from "../../domain/address.errors.ts";
import type { Address } from "../../domain/address.types.ts";
import type { IAddressRepository } from "../../domain/repositories/address.repository.interface.ts";

export type GetAddressInput = {
  userId: string;
};

export interface GetAddress {
  execute(input: GetAddressInput): Promise<Address>;
}

export class GetAddressUseCase implements GetAddress {
  constructor(private readonly addressRepository: IAddressRepository) {}

  async execute(input: GetAddressInput): Promise<Address> {
    const address = await this.addressRepository.findByUserId(input.userId);
    if (!address) {
      throw new AddressNotFoundError();
    }
    return address;
  }
}
