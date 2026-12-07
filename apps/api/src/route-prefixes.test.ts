import { describe, expect, it } from "vitest";
import { Elysia } from "elysia";

process.env.API_VERSION = "v1";
process.env.BETTER_AUTH_SECRET = "12345678901234567890123456789012";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.DATABASE_URL = "postgres://localhost:5432/spinova";

const {
  addressRoutes,
  cartRoutes,
  chatRoutes,
  checkoutRoutes,
  orderRoutes,
  productRoutes,
  wishlistRoutes,
} = await import("./composition-root.ts").then(({ createRouteModules }) =>
  createRouteModules(),
);

describe("Elysia Route Prefixes", () => {
  it("registers cart routes with /cart prefix", () => {
    const routePaths = cartRoutes.routes.map((r) => `${r.method} ${r.path}`);

    expect(routePaths).toContain("GET /cart/");
    expect(routePaths).toContain("POST /cart/items/:productId");
    expect(routePaths).toContain("PATCH /cart/items/:productId");
  });

  it("registers order query routes with /orders prefix", () => {
    const routePaths = orderRoutes.routes.map((r) => `${r.method} ${r.path}`);

    expect(routePaths).toContain("GET /orders/");
    expect(routePaths).toContain("GET /orders/:id");
  });

  it("registers checkout route with /orders prefix", () => {
    const routePaths = checkoutRoutes.routes.map(
      (r) => `${r.method} ${r.path}`,
    );

    expect(routePaths).toContain("POST /orders/");
  });

  it("registers address routes with /address prefix", () => {
    const routePaths = addressRoutes.routes.map((r) => `${r.method} ${r.path}`);

    expect(routePaths).toContain("GET /address/");
    expect(routePaths).toContain("POST /address/");
    expect(routePaths).toContain("PATCH /address/");
    expect(routePaths).toContain("DELETE /address/");
  });

  it("registers wishlist routes with /wishlist prefix", () => {
    const routePaths = wishlistRoutes.routes.map(
      (r) => `${r.method} ${r.path}`,
    );

    expect(routePaths).toContain("GET /wishlist/");
    expect(routePaths).toContain("POST /wishlist/:productId");
    expect(routePaths).toContain("DELETE /wishlist/:productId");
  });

  it("registers product routes with /products prefix", () => {
    const routePaths = productRoutes.routes.map((r) => `${r.method} ${r.path}`);

    expect(routePaths).toContain("GET /products/");
    expect(routePaths).toContain("GET /products/:id");
  });

  it("registers chat routes with /chat prefix", () => {
    const routePaths = chatRoutes.routes.map((r) => `${r.method} ${r.path}`);

    expect(routePaths).toContain("GET /chat/threads");
    expect(routePaths).toContain("GET /chat/threads/:threadId");
    expect(routePaths).toContain("DELETE /chat/threads/:threadId");
    expect(routePaths).toContain("POST /chat/messages");
  });

  it("matches incoming requests without trailing slashes", async () => {
    const { node } = await import("@elysia/node");
    const { errorHandlerPlugin } =
      await import("./http/plugins/error-handler.ts");

    const app = new Elysia({ adapter: node(), normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(cartRoutes)
      .use(orderRoutes)
      .use(checkoutRoutes)
      .use(addressRoutes)
      .use(wishlistRoutes);

    const cartRes = await app.handle(new Request("http://localhost/cart"));
    expect(cartRes.status).toBe(401);

    const ordersRes = await app.handle(new Request("http://localhost/orders"));
    expect(ordersRes.status).toBe(401);

    const addressRes = await app.handle(
      new Request("http://localhost/address"),
    );
    expect(addressRes.status).toBe(401);

    const wishlistRes = await app.handle(
      new Request("http://localhost/wishlist"),
    );
    expect(wishlistRes.status).toBe(401);
  });
});
