import type { AuthPlugin } from "../../../../http/plugins/better-auth.ts";
import { Elysia } from "elysia";

import type { CreateAddress } from "../../application/use-cases/create-address.use-case.ts";
import type { DeleteAddress } from "../../application/use-cases/delete-address.use-case.ts";
import type { GetDefaultAddress } from "../../application/use-cases/get-default-address.use-case.ts";
import type { ListAddresses } from "../../application/use-cases/list-addresses.use-case.ts";
import type { UpdateAddress } from "../../application/use-cases/update-address.use-case.ts";
import {
  AddressDeleteResponseSchema,
  AddressListResponseSchema,
  AddressParamsSchema,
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
  listAddresses: ListAddresses;
  getDefaultAddress: GetDefaultAddress;
  createAddress: CreateAddress;
  updateAddress: UpdateAddress;
  deleteAddress: DeleteAddress;
}

export const createAddressRoutes = (deps: AddressRoutesDependencies) => {
  return new Elysia({
    prefix: "/addresses",
    name: "address-routes",
    normalize: "typebox",
  })
    .use(deps.authPlugin)
    .use(addressErrorMapper)
    .get(
      "/",
      async ({ user }) => {
        const addresses = await deps.listAddresses.execute({
          userId: user.id,
        });
        return { data: addresses };
      },
      {
        auth: true,
        response: {
          200: AddressListResponseSchema,
          401: UnauthorizedResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "listAddresses",
          summary: "List addresses",
          description:
            "Returns all saved shipping and billing addresses for the authenticated user.",
          tags: ["Addresses"],
        },
      },
    )
    .get(
      "/default",
      async ({ user }) => {
        const address = await deps.getDefaultAddress.execute({
          userId: user.id,
        });
        return { data: address };
      },
      {
        auth: true,
        response: {
          200: AddressResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "getDefaultAddress",
          summary: "Get default address",
          description:
            "Returns the authenticated user's primary/default shipping address.",
          tags: ["Addresses"],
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
        auth: true,
        body: CreateAddressBodySchema,
        response: {
          201: AddressResponseSchema,
          401: UnauthorizedResponseSchema,
          422: ValidationErrorResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "createAddress",
          summary: "Create address",
          description:
            "Creates a new shipping or billing address for the authenticated user.",
          tags: ["Addresses"],
        },
      },
    )
    .patch(
      "/:addressId",
      async ({ user, params: { addressId }, body }) => {
        const address = await deps.updateAddress.execute({
          userId: user.id,
          addressId,
          data: body,
        });
        return { data: address };
      },
      {
        auth: true,
        params: AddressParamsSchema,
        body: UpdateAddressBodySchema,
        response: {
          200: AddressResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          422: ValidationErrorResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "updateAddress",
          summary: "Update address",
          description:
            "Updates details of an existing address for the authenticated user.",
          tags: ["Addresses"],
        },
      },
    )
    .delete(
      "/:addressId",
      async ({ user, params: { addressId } }) => {
        await deps.deleteAddress.execute({ userId: user.id, addressId });
        return new Response(null, { status: 204 });
      },
      {
        auth: true,
        params: AddressParamsSchema,
        response: {
          204: AddressDeleteResponseSchema,
          401: UnauthorizedResponseSchema,
          404: NotFoundResponseSchema,
          409: ConflictResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "deleteAddress",
          summary: "Delete address",
          description:
            "Deletes a specified address for the authenticated user if it has no associated orders.",
          tags: ["Addresses"],
        },
      },
    );
};
