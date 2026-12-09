import { DomainError } from "./domain.ts";

export class ProductNotFoundError extends DomainError {
  public readonly code = "PRODUCT_NOT_FOUND";
  public readonly productId: string;

  constructor(productId: string, message = "Product not found.") {
    super(message, { details: { productId } });
    this.productId = productId;
  }
}
