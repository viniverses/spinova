import type { AuthPlugin } from "../../../../http/plugins/better-auth.ts";
import {
  RATE_LIMIT_PRESETS,
  userRateLimit,
  type RateLimitConfig,
} from "../../../../http/plugins/rate-limit.ts";
import { TooManyRequestsResponseSchema } from "../../../../http/schemas/error.schemas.ts";
import { Elysia } from "elysia";

import type { CreateAddress } from "../../application/use-cases/create-address.use-case.ts";
import type { DeleteAddress } from "../../application/use-cases/delete-address.use-case.ts";
import type { GetAddress } from "../../application/use-cases/get-address.use-case.ts";
import type { UpdateAddress } from "../../application/use-cases/update-address.use-case.ts";
import {
  AddressDeleteResponseSchema,
  AddressResponseSchema,
  ConflictResponseSchema,
  CreateAddressBodySchema,
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  UnauthorizedResponseSchema,
  UpdateAddressBodySchema,
  ValidationErrorResponseSchema,
} from "./address.schemas.ts";
import { addressErrorMapper } from "./address.error-mapper.ts";

export interface AddressRoutesDependencies {
  authPlugin: AuthPlugin;
  getAddress: GetAddress;
  createAddress: CreateAddress;
  updateAddress: UpdateAddress;
  deleteAddress: DeleteAddress;
  rateLimitOptions?: RateLimitConfig;
}

export const createAddressRoutes = (deps: AddressRoutesDependencies) => {
  return new Elysia({
    prefix: "/address",
    name: "address-routes",
    normalize: "typebox",
  })
    .use(deps.authPlugin)
    .use(addressErrorMapper)
    .guard({ auth: true })
    .use(
      userRateLimit({
        ...RATE_LIMIT_PRESETS.address,
        ...deps.rateLimitOptions,
      }),
    )
    .get(
      "/",
      async ({ user }) => {
        const address = await deps.getAddress.execute({
          userId: user.id,
        });
        return { data: address };
      },
      {
        response: {
          200: AddressResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "getAddress",
          summary: "Get address",
          description:
            "Returns the authenticated user's saved shipping address.",
          tags: ["Address"],
        },
      },
    )
    .post(
      "/",
      async ({ user, body, set }) => {
        const address = await deps.createAddress.execute({
          userId: user.id,
          data: body,
        });
        set.status = 201;
        return { data: address };
      },
      {
        body: CreateAddressBodySchema,
        response: {
          201: AddressResponseSchema,
          401: UnauthorizedResponseSchema,
          409: ConflictResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "createAddress",
          summary: "Create address",
          description:
            "Creates the shipping address for the authenticated user.",
          tags: ["Address"],
        },
      },
    )
    .patch(
      "/",
      async ({ user, body }) => {
        const address = await deps.updateAddress.execute({
          userId: user.id,
          data: body,
        });
        return { data: address };
      },
      {
        body: UpdateAddressBodySchema,
        response: {
          200: AddressResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "updateAddress",
          summary: "Update address",
          description:
            "Updates details of the authenticated user's shipping address.",
          tags: ["Address"],
        },
      },
    )
    .delete(
      "/",
      async ({ user }) => {
        await deps.deleteAddress.execute({ userId: user.id });
        return new Response(null, { status: 204 });
      },
      {
        response: {
          204: AddressDeleteResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          409: ConflictResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "deleteAddress",
          summary: "Delete address",
          description:
            "Deletes the authenticated user's shipping address if it has no associated orders.",
          tags: ["Address"],
        },
      },
    );
};
