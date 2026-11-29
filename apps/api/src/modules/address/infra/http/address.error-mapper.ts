import { createDomainErrorMapper } from "../../../../http/plugins/domain-error-mapper.ts";
import {
  AddressAlreadyExistsError,
  AddressHasOrdersError,
  AddressNotFoundError,
} from "../../domain/address.errors.ts";

export const addressErrorMapper = createDomainErrorMapper(
  "address-error-mapper",
  [
    { errorType: AddressAlreadyExistsError, status: 409 },
    { errorType: AddressHasOrdersError, status: 409 },
    { errorType: AddressNotFoundError, status: 404 },
  ],
);
