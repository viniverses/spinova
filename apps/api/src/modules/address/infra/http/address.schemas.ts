import { t as Type, type Static } from "elysia";
import {
  AddressSchema,
  type AddressDto,
} from "../../../../http/schemas/address.schemas.ts";
export {
  ConflictResponseSchema,
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
} from "../../../../http/schemas/error.schemas.ts";

export { AddressSchema, type AddressDto };

export const AddressResponseSchema = Type.Object({
  data: AddressSchema,
});

export const CreateAddressBodySchema = Type.Object(
  {
    label: Type.String({ minLength: 1, maxLength: 50 }),
    street: Type.String({ minLength: 1, maxLength: 255 }),
    number: Type.String({ minLength: 1, maxLength: 30 }),
    complement: Type.Optional(Type.Nullable(Type.String({ maxLength: 100 }))),
    neighborhood: Type.Optional(Type.Nullable(Type.String({ maxLength: 100 }))),
    city: Type.String({ minLength: 1, maxLength: 100 }),
    state: Type.String({ minLength: 1, maxLength: 100 }),
    zipCode: Type.String({ minLength: 8, maxLength: 20 }),
    country: Type.Optional(Type.String({ minLength: 2, maxLength: 2 })),
  },
  { additionalProperties: false },
);

export const UpdateAddressBodySchema = Type.Partial(CreateAddressBodySchema, {
  additionalProperties: false,
  minProperties: 1,
});

export const AddressDeleteResponseSchema = Type.Void({
  description: "Address deleted successfully.",
});

export type CreateAddressInput = Static<typeof CreateAddressBodySchema>;
export type UpdateAddressInput = Static<typeof UpdateAddressBodySchema>;
export type AddressDeleteResponse = Static<typeof AddressDeleteResponseSchema>;
