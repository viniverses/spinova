import type { AuthPlugin } from "../../../../http/plugins/better-auth.ts";
import {
  RATE_LIMIT_PRESETS,
  userRateLimit,
  type RateLimitConfig,
} from "../../../../http/plugins/rate-limit.ts";
import { TooManyRequestsResponseSchema } from "../../../../http/schemas/error.schemas.ts";
import { Elysia } from "elysia";

import type { FindOrderById } from "../../application/use-cases/find-order-by-id.use-case.ts";
import type { ListOrders } from "../../application/use-cases/list-orders.use-case.ts";
import {
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  OrderDetailResponseSchema,
  OrderListQuerySchema,
  OrderListResponseSchema,
  OrderParamsSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
} from "./order.schemas.ts";
import { OrderPresenter } from "./presentation/order.presenter.ts";
import { orderErrorMapper } from "./order.error-mapper.ts";

export interface OrderRoutesDependencies {
  authPlugin: AuthPlugin;
  listOrders: ListOrders;
  findOrderById: FindOrderById;
  rateLimitOptions?: RateLimitConfig;
}

export const createOrderRoutes = (deps: OrderRoutesDependencies) => {
  return new Elysia({
    prefix: "/orders",
    name: "order-routes",
    normalize: "typebox",
  })
    .use(deps.authPlugin)
    .use(orderErrorMapper)
    .guard({ auth: true })
    .use(
      userRateLimit({
        ...RATE_LIMIT_PRESETS.orders,
        ...deps.rateLimitOptions,
      }),
    )
    .get(
      "/",
      async ({ user, query }) => {
        const result = await deps.listOrders.execute({
          userId: user.id,
          page: query.page,
          pageSize: query.pageSize,
        });
        return {
          data: result.orders.map(OrderPresenter.toDetail),
          pagination: result.pagination,
        };
      },
      {
        query: OrderListQuerySchema,
        response: {
          200: OrderListResponseSchema,
          401: UnauthorizedResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "listOrders",
          summary: "List orders",
          description: "Returns paginated orders for the authenticated user.",
          tags: ["Orders"],
        },
      },
    )
    .get(
      "/:id",
      async ({ user, params }) => {
        const order = await deps.findOrderById.execute({
          userId: user.id,
          orderId: params.id,
        });
        return { data: OrderPresenter.toDetail(order) };
      },
      {
        params: OrderParamsSchema,
        response: {
          200: OrderDetailResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "getOrderById",
          summary: "Get order by ID",
          description:
            "Returns order details by ID for the authenticated user.",
          tags: ["Orders"],
        },
      },
    );
};
