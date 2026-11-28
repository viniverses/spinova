import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import { createAuthPlugin } from "./better-auth.ts";
import { errorHandlerPlugin } from "./error-handler.ts";

describe("createAuthPlugin", () => {
  it("resolves user and session using the injected session resolver", async () => {
    const resolveSession = vi.fn().mockResolvedValue({
      user: { id: "user-123" },
      session: { id: "sess-1", userId: "user-123" },
    });

    const app = new Elysia()
      .use(errorHandlerPlugin)
      .use(createAuthPlugin(resolveSession))
      .get(
        "/protected",
        ({ user, session }) => ({ userId: user.id, sessionId: session.id }),
        { auth: true },
      );

    const response = await app.handle(
      new Request("http://localhost/protected", {
        headers: { authorization: "Bearer token-123" },
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      userId: "user-123",
      sessionId: "sess-1",
    });
    expect(resolveSession).toHaveBeenCalledTimes(1);
    const [{ headers }] = resolveSession.mock.calls[0]!;
    expect(headers.get("authorization")).toBe("Bearer token-123");
  });

  it("returns 401 when the session resolver returns null", async () => {
    const resolveSession = vi.fn().mockResolvedValue(null);

    const app = new Elysia()
      .use(errorHandlerPlugin)
      .use(createAuthPlugin(resolveSession))
      .get("/protected", () => ({ ok: true }), { auth: true });

    const response = await app.handle(new Request("http://localhost/protected"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "Session invalid or expired.",
      },
    });
  });
});
