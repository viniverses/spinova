import { describe, expect, it, vi } from "vitest";

import { AddressAlreadyExistsError } from "../../domain/address.errors.ts";
import type { Address, CreateAddressData } from "../../domain/address.types.ts";
import type { IAddressRepository } from "../../domain/repositories/address.repository.interface.ts";
import { CreateAddressUseCase } from "./create-address.use-case.ts";

describe("CreateAddressUseCase", () => {
  const inputDto: CreateAddressData = {
    label: "Trabalho",
    street: "Av. Paulista",
    number: "1000",
    city: "São Paulo",
    state: "SP",
    zipCode: "01310-100",
  };

  it("creates and returns a new address", async () => {
    const mockCreatedAddress: Address = {
      id: "addr-2",
      label: inputDto.label,
      street: inputDto.street,
      number: inputDto.number,
      complement: null,
      neighborhood: null,
      city: inputDto.city,
      state: inputDto.state,
      zipCode: inputDto.zipCode,
      country: "BR",
    };

    const mockRepo: IAddressRepository = {
      findByUserId: vi.fn(),
      create: vi.fn().mockResolvedValue({
        kind: "created",
        address: mockCreatedAddress,
      }),
      update: vi.fn(),
      delete: vi.fn(),
    };

    const useCase = new CreateAddressUseCase(mockRepo);
    const result = await useCase.execute({
      userId: "user-123",
      data: inputDto,
    });

    expect(mockRepo.create).toHaveBeenCalledWith("user-123", inputDto);
    expect(result).toEqual(mockCreatedAddress);
  });

  it("throws AddressAlreadyExistsError when the user already has an address", async () => {
    const mockRepo: IAddressRepository = {
      findByUserId: vi.fn(),
      create: vi.fn().mockResolvedValue({ kind: "already-exists" }),
      update: vi.fn(),
      delete: vi.fn(),
    };

    const useCase = new CreateAddressUseCase(mockRepo);

    await expect(
      useCase.execute({
        userId: "user-123",
        data: inputDto,
      }),
    ).rejects.toThrow(AddressAlreadyExistsError);
  });
});
