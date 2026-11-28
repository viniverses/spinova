import { t as Type, type Static } from "elysia";

export const OrderStatusSchema = Type.Union([
  Type.Literal("pending"),
  Type.Literal("paid"),
  Type.Literal("processing"),
  Type.Literal("shipped"),
  Type.Literal("delivered"),
  Type.Literal("cancelled"),
  Type.Literal("refunded"),
]);

export type OrderStatus = Static<typeof OrderStatusSchema>;
