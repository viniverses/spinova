import { DomainError } from "../../../shared/errors/domain.ts";

export class AddressAlreadyExistsError extends DomainError {
  public readonly code = "ADDRESS_ALREADY_EXISTS";

  constructor(message = "User already has a registered address.") {
    super(message);
  }
}

export class AddressNotFoundError extends DomainError {
  public readonly code = "ADDRESS_NOT_FOUND";

  constructor(message = "Address not found.") {
    super(message);
  }
}
export class AddressHasOrdersError extends DomainError {
  public readonly code = "ADDRESS_HAS_ORDERS";
  public readonly addressId: string;

  constructor(
    addressId: string,
    message = "Cannot delete address linked to orders.",
  ) {
    super(message, { details: { addressId } });
    this.addressId = addressId;
  }
}
