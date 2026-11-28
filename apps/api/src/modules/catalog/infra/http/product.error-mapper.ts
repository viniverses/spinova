import { createDomainErrorMapper } from "../../../../http/plugins/domain-error-mapper.ts";
import {
  InvalidProductFilterError,
  ProductNotFoundError,
} from "../../domain/product.errors.ts";

export const productErrorMapper = createDomainErrorMapper(
  "product-error-mapper",
  [
    { errorType: ProductNotFoundError, status: 404 },
    { errorType: InvalidProductFilterError, status: 400 },
  ],
);
