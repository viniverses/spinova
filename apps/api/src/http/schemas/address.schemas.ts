import { t as Type, type Static } from "elysia";

import { NullableStringSchema } from "./common.schemas.ts";

export const AddressBaseSchema = Type.Object({
  id: Type.String({ format: "uuid" }),
  label: Type.String(),
  street: Type.String(),
  number: Type.String(),
  complement: NullableStringSchema,
  neighborhood: NullableStringSchema,
  city: Type.String(),
  state: Type.String(),
  zipCode: Type.String(),
  country: Type.String(),
});

export const AddressSchema = Type.Composite([
  AddressBaseSchema,
  Type.Object({
    isDefault: Type.Boolean(),
  }),
]);

export type AddressDto = Static<typeof AddressSchema>;
