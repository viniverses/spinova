import { DomainError } from "../../../shared/errors/domain.ts";

export { ProductNotFoundError } from "../../../shared/errors/product-not-found.ts";

export type ProductFilterErrorCode =
  | "EMPTY_SEARCH"
  | "INVALID_PRICE_RANGE"
  | "CONFLICTING_FILTERS";

export class InvalidProductFilterError extends DomainError {
  public readonly code: ProductFilterErrorCode;

  constructor(
    code: ProductFilterErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message, { details });
    this.code = code;
  }
}
