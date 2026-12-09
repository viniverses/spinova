import { DomainError } from "./domain.ts";

export class InsufficientStockError extends DomainError {
  public readonly code = "INSUFFICIENT_STOCK";
  public readonly productId: string;

  constructor(
    productId: string,
    message = "The requested quantity is not available.",
  ) {
    super(message, { details: { productId } });
    this.productId = productId;
  }
}
