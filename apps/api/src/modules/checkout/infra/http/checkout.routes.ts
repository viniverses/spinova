import type { AuthPlugin } from "../../../../http/plugins/better-auth.ts";
import {
  RATE_LIMIT_PRESETS,
  userRateLimit,
  type RateLimitConfig,
} from "../../../../http/plugins/rate-limit.ts";
import { TooManyRequestsResponseSchema } from "../../../../http/schemas/error.schemas.ts";
import { Elysia } from "elysia";

import type { CheckoutCart } from "../../application/use-cases/checkout-cart.use-case.ts";
import {
  CheckoutBadRequestResponseSchema,
  CheckoutConflictResponseSchema,
  CompletedOrderResponseSchema,
  InternalServerErrorResponseSchema,
  UnauthorizedResponseSchema,
} from "./checkout.schemas.ts";
import { CheckoutPresenter } from "./presentation/checkout.presenter.ts";
import { checkoutErrorMapper } from "./checkout.error-mapper.ts";

export interface CheckoutRoutesDependencies {
  authPlugin: AuthPlugin;
  checkoutCart: CheckoutCart;
  rateLimitOptions?: RateLimitConfig;
}

export const createCheckoutRoutes = (deps: CheckoutRoutesDependencies) => {
  return new Elysia({
    prefix: "/orders",
    name: "checkout-routes",
    normalize: "typebox",
  })
    .use(deps.authPlugin)
    .use(checkoutErrorMapper)
    .guard({ auth: true })
    .use(
      userRateLimit({
        ...RATE_LIMIT_PRESETS.checkout,
        ...deps.rateLimitOptions,
      }),
    )
    .post(
      "/",
      async ({ user, set }) => {
        const order = await deps.checkoutCart.execute({ userId: user.id });
        set.status = 201;
        return { data: CheckoutPresenter.toCompleted(order) };
      },
      {
        response: {
          201: CompletedOrderResponseSchema,
          400: CheckoutBadRequestResponseSchema,
          401: UnauthorizedResponseSchema,
          409: CheckoutConflictResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "createOrderFromCart",
          summary: "Checkout cart",
          description:
            "Creates an order from the authenticated user's cart and clears it atomically.",
          tags: ["Orders"],
        },
      },
    );
};
