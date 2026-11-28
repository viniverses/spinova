export {
  createProductRoutes,
  type ProductRoutesDependencies,
} from "./infra/http/product.routes.ts";
export {
  type FindProductById,
  FindProductByIdUseCase,
} from "./application/use-cases/find-product-by-id.use-case.ts";
export {
  type ListProducts,
  ListProductsUseCase,
} from "./application/use-cases/list-products.use-case.ts";
export type * from "./domain/product.types.ts";
export type * from "./domain/product-summary.ts";
