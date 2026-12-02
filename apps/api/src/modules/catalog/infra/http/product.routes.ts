import { Elysia } from "elysia";

import {
  publicRateLimit,
  RATE_LIMIT_PRESETS,
  type PublicRateLimitConfig,
} from "../../../../http/plugins/rate-limit.ts";
import { TooManyRequestsResponseSchema } from "../../../../http/schemas/error.schemas.ts";
import type { FindProductById } from "../../application/use-cases/find-product-by-id.use-case.ts";
import type { ListProducts } from "../../application/use-cases/list-products.use-case.ts";
import { productErrorMapper } from "./product.error-mapper.ts";
import {
  BadRequestResponseSchema,
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  ProductDetailResponseSchema,
  ProductListQuerySchema,
  ProductListResponseSchema,
  ProductParamsSchema,
  ValidationErrorResponseSchema,
} from "./product.schemas.ts";

export interface ProductRoutesDependencies {
  listProducts: ListProducts;
  findProductById: FindProductById;
  rateLimitOptions?: PublicRateLimitConfig;
}

export const createProductRoutes = (deps: ProductRoutesDependencies) => {
  return new Elysia({
    prefix: "/products",
    name: "product-routes",
    normalize: "typebox",
  })
    .use(productErrorMapper)
    .use(
      publicRateLimit({
        ...RATE_LIMIT_PRESETS.catalog,
        ...deps.rateLimitOptions,
      }),
    )
    .get(
      "/",
      async ({ query }) => {
        const result = await deps.listProducts.execute(query);
        return { data: result.items, pagination: result.pagination };
      },
      {
        query: ProductListQuerySchema,
        response: {
          200: ProductListResponseSchema,
          400: BadRequestResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "listProducts",
          summary: "List products",
          description:
            "Returns paginated products for the catalog and home screen. Supports combinable filters, dynamic collections, and curated sections.",
          tags: ["Products"],
        },
      },
    )
    .get(
      "/:id",
      async ({ params }) => {
        const product = await deps.findProductById.execute({ id: params.id });
        return { data: product };
      },
      {
        params: ProductParamsSchema,
        response: {
          200: ProductDetailResponseSchema,
          404: NotFoundResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "getProductById",
          summary: "Get a product",
          description:
            "Returns complete data for a product edition, including images, tags, and categories.",
          tags: ["Products"],
        },
      },
    );
};
