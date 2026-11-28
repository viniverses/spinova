export {
  createWishlistRoutes,
  type WishlistRoutesDependencies,
} from "./infra/http/wishlist.routes.ts";
export {
  type AddToWishlist,
  AddToWishlistUseCase,
} from "./application/use-cases/add-to-wishlist.use-case.ts";
export {
  type GetWishlist,
  GetWishlistUseCase,
} from "./application/use-cases/get-wishlist.use-case.ts";
export {
  type RemoveFromWishlist,
  RemoveFromWishlistUseCase,
} from "./application/use-cases/remove-from-wishlist.use-case.ts";
export type * from "./domain/wishlist.types.ts";

export type * from "./application/wishlist-item.ts";
