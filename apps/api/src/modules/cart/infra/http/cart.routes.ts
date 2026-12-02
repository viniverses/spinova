import type { AuthPlugin } from "../../../../http/plugins/better-auth.ts";
import {
  RATE_LIMIT_PRESETS,
  userRateLimit,
  type RateLimitConfig,
} from "../../../../http/plugins/rate-limit.ts";
import { TooManyRequestsResponseSchema } from "../../../../http/schemas/error.schemas.ts";
import { Elysia } from "elysia";

import type { AddToCart } from "../../application/use-cases/add-to-cart.use-case.ts";
import type { GetCart } from "../../application/use-cases/get-cart.use-case.ts";
import type { UpdateCartQuantity } from "../../application/use-cases/update-cart-quantity.use-case.ts";
import {
  CartItemParamsSchema,
  CartResponseSchema,
  ConflictResponseSchema,
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  UnauthorizedResponseSchema,
  UpdateCartItemBodySchema,
  ValidationErrorResponseSchema,
} from "./cart.schemas.ts";
import { CartPresenter } from "./presentation/cart.presenter.ts";
import { cartErrorMapper } from "./cart.error-mapper.ts";

export interface CartRoutesDependencies {
  authPlugin: AuthPlugin;
  getCart: GetCart;
  addToCart: AddToCart;
  updateCartQuantity: UpdateCartQuantity;
  rateLimitOptions?: RateLimitConfig;
}

export const createCartRoutes = (deps: CartRoutesDependencies) => {
  return new Elysia({
    prefix: "/cart",
    name: "cart-routes",
    normalize: "typebox",
  })
    .use(deps.authPlugin)
    .use(cartErrorMapper)
    .guard({ auth: true })
    .use(
      userRateLimit({
        ...RATE_LIMIT_PRESETS.cart,
        ...deps.rateLimitOptions,
      }),
    )
    .get(
      "/",
      async ({ user }) => {
        const cart = await deps.getCart.execute({ userId: user.id });
        return { data: CartPresenter.toResponse(cart) };
      },
      {
        response: {
          200: CartResponseSchema,
          401: UnauthorizedResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "getCart",
          summary: "Get cart",
          description: "Returns the authenticated user's persisted cart.",
          tags: ["Cart"],
        },
      },
    )
    .post(
      "/items/:productId",
      async ({ user, params }) => {
        await deps.addToCart.execute({
          userId: user.id,
          productId: params.productId,
        });
        const cart = await deps.getCart.execute({ userId: user.id });
        return { data: CartPresenter.toResponse(cart) };
      },
      {
        params: CartItemParamsSchema,
        response: {
          200: CartResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          409: ConflictResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "addCartItem",
          summary: "Add product to cart",
          description: "Adds one unit of a product to the persisted cart.",
          tags: ["Cart"],
        },
      },
    )
    .patch(
      "/items/:productId",
      async ({ user, params, body }) => {
        await deps.updateCartQuantity.execute({
          userId: user.id,
          productId: params.productId,
          quantity: body.quantity,
        });
        const cart = await deps.getCart.execute({ userId: user.id });
        return { data: CartPresenter.toResponse(cart) };
      },
      {
        params: CartItemParamsSchema,
        body: UpdateCartItemBodySchema,
        response: {
          200: CartResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          409: ConflictResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "updateCartItemQuantity",
          summary: "Update cart item quantity",
          description:
            "Sets a persisted cart item's quantity. Zero removes the item.",
          tags: ["Cart"],
        },
      },
    );
};
