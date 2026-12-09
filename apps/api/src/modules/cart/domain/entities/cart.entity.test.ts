import { describe, expect, it } from "vitest";

import type { CartProduct } from "../cart-product.ts";
import {
  CartItemNotFoundError,
  InsufficientStockError,
  InvalidCartError,
  InvalidCartQuantityError,
} from "../cart.errors.ts";
import { Cart, CartItemEntity } from "./index.ts";

const createMockProduct = (overrides?: Partial<CartProduct>): CartProduct => ({
  id: "prod-1", price: "150.00", ...overrides,
});

describe("Cart & CartItemEntity", () => {
  it("creates empty cart entity", () => {
    const empty = Cart.empty();
    expect(empty.id).toBeNull();
    expect(empty.items).toEqual([]);
  });

  it("holds multiple items with their quantities and unit prices", () => {
    const prod1 = createMockProduct({ price: "129.90" });
    const prod2 = createMockProduct({ id: "prod-2", price: "50.05" });

    const item1 = new CartItemEntity("item-1", 2, prod1);
    const item2 = new CartItemEntity("item-2", 3, prod2);

    expect(item1.unitPrice.cents).toBe(12990);
    expect(item2.unitPrice.cents).toBe(5005);

    const cart = new Cart("cart-123", [item1, item2]);

    expect(cart.id).toBe("cart-123");
    expect(cart.items).toHaveLength(2);
    expect(cart.items[0]?.product.id).toBe("prod-1");
    expect(cart.items[1]?.product.id).toBe("prod-2");
  });

  it("owns add, change, and remove operations", () => {
    const cart = Cart.empty();
    const product = createMockProduct();

    cart.addItem(product, 5);
    cart.addItem(product, 5);
    expect(cart.items[0]?.quantity).toBe(2);

    cart.changeQuantity(product.id, 4, 5);
    expect(cart.items[0]?.quantity).toBe(4);

    cart.removeItem(product.id);
    expect(cart.items).toHaveLength(0);
  });

  it("keeps quantity and identity invariants inside the aggregate", () => {
    const product = createMockProduct();

    expect(() => new CartItemEntity("item-1", 0, product)).toThrow(
      InvalidCartQuantityError,
    );
    expect(() => new Cart("cart-1", [
      new CartItemEntity("item-1", 1, product),
      new CartItemEntity("item-2", 1, product),
    ])).toThrow(InvalidCartError);

    const cart = new Cart("cart-1", [
      new CartItemEntity("item-1", 5, product),
    ]);
    expect(() => cart.changeQuantity(product.id, 100, 100)).toThrow(
      InvalidCartQuantityError,
    );
    expect(() => cart.addItem(product, 5)).toThrow(InsufficientStockError);
    expect(() => cart.removeItem("missing-product")).toThrow(
      CartItemNotFoundError,
    );
  });
});
