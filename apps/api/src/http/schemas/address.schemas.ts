import { t as Type, type Static } from "elysia";

import { NullableStringSchema } from "./common.schemas.ts";

export const AddressSchema = Type.Object({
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

export type AddressDto = Static<typeof AddressSchema>;
