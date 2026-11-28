import type { AuthPlugin } from "../../../../http/plugins/better-auth.ts";
import { Elysia } from "elysia";

import type { AddToWishlist } from "../../application/use-cases/add-to-wishlist.use-case.ts";
import type { GetWishlist } from "../../application/use-cases/get-wishlist.use-case.ts";
import type { RemoveFromWishlist } from "../../application/use-cases/remove-from-wishlist.use-case.ts";
import { wishlistErrorMapper } from "./wishlist.error-mapper.ts";
import {
  ConflictResponseSchema,
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
  WishlistAddResponseSchema,
  WishlistListResponseSchema,
  WishlistParamsSchema,
  WishlistRemoveResponseSchema,
} from "./wishlist.schemas.ts";

export interface WishlistRoutesDependencies {
  authPlugin: AuthPlugin;
  getWishlist: GetWishlist;
  addToWishlist: AddToWishlist;
  removeFromWishlist: RemoveFromWishlist;
}

export const createWishlistRoutes = (deps: WishlistRoutesDependencies) => {
  return new Elysia({
    prefix: "/wishlist",
    name: "wishlist-routes",
    normalize: "typebox",
  })
    .use(deps.authPlugin)
    .use(wishlistErrorMapper)
    .get(
      "/",
      async ({ user }) => {
        const items = await deps.getWishlist.execute({ userId: user.id });
        return { data: items };
      },
      {
        auth: true,
        response: {
          200: WishlistListResponseSchema,
          401: UnauthorizedResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "getWishlist",
          summary: "Get wishlist",
          description:
            "Returns all products in the authenticated user's wishlist.",
          tags: ["Wishlist"],
        },
      },
    )
    .post(
      "/:productId",
      async ({ user, params, set }) => {
        const entry = await deps.addToWishlist.execute({
          userId: user.id,
          productId: params.productId,
        });
        set.status = 201;
        return { data: entry };
      },
      {
        auth: true,
        params: WishlistParamsSchema,
        response: {
          201: WishlistAddResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          409: ConflictResponseSchema,
          422: ValidationErrorResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "addToWishlist",
          summary: "Add to wishlist",
          description: "Adds a product to the authenticated user's wishlist.",
          tags: ["Wishlist"],
        },
      },
    )
    .delete(
      "/:productId",
      async ({ user, params }) => {
        await deps.removeFromWishlist.execute({
          userId: user.id,
          productId: params.productId,
        });
        return new Response(null, { status: 204 });
      },
      {
        auth: true,
        params: WishlistParamsSchema,
        response: {
          204: WishlistRemoveResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          422: ValidationErrorResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "removeFromWishlist",
          summary: "Remove from wishlist",
          description:
            "Removes a product from the authenticated user's wishlist.",
          tags: ["Wishlist"],
        },
      },
    );
};
