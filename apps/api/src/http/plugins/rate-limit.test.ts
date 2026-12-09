import { createServer } from "node:net";
import { node } from "@elysia/node";
import { Elysia, t } from "elysia";
import { describe, expect, it } from "vitest";

import { DomainError } from "../../shared/errors/domain.ts";
import { createAuthPlugin } from "./better-auth.ts";
import { createDomainErrorMapper } from "./domain-error-mapper.ts";
import { errorHandlerPlugin } from "./error-handler.ts";
import { publicRateLimit, userRateLimit } from "./rate-limit.ts";

class TestNotFoundError extends DomainError {
  readonly code = "TEST_NOT_FOUND";
  constructor() {
    super("Missing");
  }
}

const createHeaderAuthPlugin = () =>
  createAuthPlugin(async ({ headers }) => {
    const userId = headers.get("x-test-user-id");
    if (!userId) return null;
    return {
      user: { id: userId },
      session: { id: `sess-${userId}`, userId },
    };
  });

describe("userRateLimit", () => {
  it("isolates buckets per authenticated user and ignores X-Forwarded-For", async () => {
    const authPlugin = createHeaderAuthPlugin();

    const routes = new Elysia({ prefix: "/protected", name: "protected-test" })
      .use(authPlugin)
      .guard({ auth: true })
      .use(
        userRateLimit({
          max: 1,
          duration: 60_000,
          message: "Custom limit message",
        }),
      )
      .post("/", ({ user }) => ({ userId: user.id }), {
        body: t.Object({ text: t.String({ minLength: 1 }) }),
      });

    const app = new Elysia({ adapter: node(), normalize: "typebox" })
      .use(errorHandlerPlugin)
      .use(routes);

    const send = (
      userId: string | null,
      text: string,
      forwardedFor?: string,
    ) =>
      app.handle(
        new Request("http://localhost/protected/", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(userId ? { "x-test-user-id": userId } : {}),
            ...(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}),
          },
          body: JSON.stringify({ text }),
        }),
      );

    expect((await send("user-A", "ok", "198.51.100.1")).status).toBe(200);
    expect((await send("user-B", "ok", "198.51.100.1")).status).toBe(200);

    // Rotating X-Forwarded-For does not bypass user-A's bucket
    const blocked = await send("user-A", "ok", "203.0.113.5");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(
      1,
    );
    await expect(blocked.json()).resolves.toEqual({
      error: {
        code: "TOO_MANY_REQUESTS",
        message: "Custom limit message",
      },
    });

    // Unauthenticated requests still get 401
    expect((await send(null, "ok")).status).toBe(401);

    // Validation errors still get 422
    expect((await send("user-A", "")).status).toBe(422);
  });

  it("counts failed 4xx requests against the user's quota", async () => {
    const authPlugin = createHeaderAuthPlugin();
    const errorMapper = createDomainErrorMapper("test-rate-limit-mapper", [
      { errorType: TestNotFoundError, status: 404 },
    ]);

    const routes = new Elysia({ prefix: "/items", name: "items-test" })
      .use(authPlugin)
      .use(errorMapper)
      .guard({ auth: true })
      .use(userRateLimit({ max: 1, duration: 60_000 }))
      .get("/:id", () => {
        throw new TestNotFoundError();
      });

    const app = new Elysia({ adapter: node() })
      .use(errorHandlerPlugin)
      .use(routes);

    const headers = { "x-test-user-id": "user-A" };
    expect(
      (await app.handle(new Request("http://localhost/items/1", { headers })))
        .status,
    ).toBe(404);
    expect(
      (await app.handle(new Request("http://localhost/items/2", { headers })))
        .status,
    ).toBe(429);
  });

  it("keeps rate limit buckets scoped per route module without leaking to siblings", async () => {
    const authPlugin = createHeaderAuthPlugin();

    const moduleA = new Elysia({ prefix: "/orders", name: "module-a" })
      .use(authPlugin)
      .guard({ auth: true })
      .use(userRateLimit({ max: 1, duration: 60_000 }))
      .post("/", () => ({ created: true }));

    const moduleB = new Elysia({ prefix: "/orders", name: "module-b" })
      .use(authPlugin)
      .guard({ auth: true })
      .use(userRateLimit({ max: 1, duration: 60_000 }))
      .get("/", () => ({ items: [] }));

    const publicModule = new Elysia({ prefix: "/health", name: "health" }).get(
      "/",
      () => ({ ok: true }),
    );

    const app = new Elysia({ adapter: node() })
      .use(errorHandlerPlugin)
      .use(moduleA)
      .use(moduleB)
      .use(publicModule);

    const headers = { "x-test-user-id": "user-A" };

    expect(
      (
        await app.handle(
          new Request("http://localhost/orders/", { method: "POST", headers }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await app.handle(
          new Request("http://localhost/orders/", { method: "POST", headers }),
        )
      ).status,
    ).toBe(429);

    // Separate module on the same /orders prefix has its own bucket
    expect(
      (
        await app.handle(
          new Request("http://localhost/orders/", { method: "GET", headers }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await app.handle(
          new Request("http://localhost/orders/", { method: "GET", headers }),
        )
      ).status,
    ).toBe(429);

    // Public sibling route is unaffected by authenticated guard or rate limit
    expect(
      (await app.handle(new Request("http://localhost/health/"))).status,
    ).toBe(200);
  });
});

describe("publicRateLimit", () => {
  it("enforces limits without trusting X-Forwarded-For by default", async () => {
    const publicRoutes = new Elysia({ prefix: "/public", name: "public-test" })
      .use(publicRateLimit({ max: 1, duration: 60_000 }))
      .get("/", () => ({ ok: true }));

    const app = new Elysia({ adapter: node() })
      .use(errorHandlerPlugin)
      .use(publicRoutes);

    expect(
      (
        await app.handle(
          new Request("http://localhost/public/", {
            headers: { "x-forwarded-for": "198.51.100.1" },
          }),
        )
      ).status,
    ).toBe(200);

    const second = await app.handle(
      new Request("http://localhost/public/", {
        headers: { "x-forwarded-for": "203.0.113.99" },
      }),
    );
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    const body = (await second.json()) as { error: { code: string } };
    expect(body.error.code).toBe("TOO_MANY_REQUESTS");
  });

  it("isolates public clients using trustedProxyHeader when configured", async () => {
    const publicRoutes = new Elysia({ prefix: "/public", name: "proxy-test" })
      .use(
        publicRateLimit({
          max: 1,
          duration: 60_000,
          trustedProxyHeader: "x-vercel-forwarded-for",
        }),
      )
      .get("/", () => ({ ok: true }));

    const app = new Elysia({ adapter: node() })
      .use(errorHandlerPlugin)
      .use(publicRoutes);

    expect(
      (
        await app.handle(
          new Request("http://localhost/public/", {
            headers: { "x-vercel-forwarded-for": "198.51.100.1" },
          }),
        )
      ).status,
    ).toBe(200);

    // Different client IP via trusted header gets its own bucket
    expect(
      (
        await app.handle(
          new Request("http://localhost/public/", {
            headers: { "x-vercel-forwarded-for": "203.0.113.99" },
          }),
        )
      ).status,
    ).toBe(200);

    // First client IP is now rate limited
    expect(
      (
        await app.handle(
          new Request("http://localhost/public/", {
            headers: { "x-vercel-forwarded-for": "198.51.100.1" },
          }),
        )
      ).status,
    ).toBe(429);
  });

  it("falls back cleanly when listening on @elysia/node where server.requestIP throws", async () => {
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer();
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", () => {
        const address = probe.address();
        if (!address || typeof address === "string") {
          probe.close(() => reject(new Error("Failed to allocate test port")));
          return;
        }
        probe.close((err) => (err ? reject(err) : resolve(address.port)));
      });
    });

    const publicRoutes = new Elysia({ prefix: "/public", name: "node-listen" })
      .use(publicRateLimit({ max: 1, duration: 60_000 }))
      .get("/", () => ({ ok: true }));

    const app = new Elysia({ adapter: node() })
      .use(errorHandlerPlugin)
      .use(publicRoutes);

    const server = await new Promise<{ stop: () => unknown }>((resolve) => {
      app.listen({ port, hostname: "127.0.0.1" }, (info) => resolve(info));
    });

    try {
      const first = await fetch(`http://127.0.0.1:${port}/public/`);
      expect(first.status).toBe(200);
      await expect(first.json()).resolves.toEqual({ ok: true });

      const second = await fetch(`http://127.0.0.1:${port}/public/`);
      expect(second.status).toBe(429);
      const body = (await second.json()) as { error: { code: string } };
      expect(body.error.code).toBe("TOO_MANY_REQUESTS");
    } finally {
      await server.stop();
    }
  });
});
