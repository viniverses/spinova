import { node } from "@elysia/node";
import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import type { Options as RateLimitOptions } from "elysia-rate-limit";

import {
  createAuthPlugin,
  type SessionResolver,
} from "../../../../http/plugins/better-auth.ts";
import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import type { StreamChatMessage } from "../../application/use-cases/stream-chat-message.use-case.ts";
import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import { createChatRoutes } from "./chat.routes.ts";

const createTestApp = (
  auth: boolean | SessionResolver,
  streamChatMessage: StreamChatMessage,
  rateLimitOptions?: Partial<RateLimitOptions>,
) => {
  const resolveSession: SessionResolver =
    typeof auth === "function"
      ? auth
      : async () =>
          auth
            ? ({
                user: { id: "user-1", email: "vinyl@spinova.com", name: "Vinícius" },
                session: { id: "sess-1", userId: "user-1" },
              } as never)
            : null;

  const authPlugin = createAuthPlugin(resolveSession);

  return new Elysia({ adapter: node(), normalize: "typebox" })
    .use(errorHandlerPlugin)
    .use(
      createChatRoutes({
        authPlugin,
        streamChatMessage,
        rateLimitOptions,
      }),
    );
};

const createHeaderSessionResolver = (): SessionResolver => async ({ headers }) => {
  const userId = headers.get("x-test-user-id");
  if (!userId) return null;
  return {
    user: { id: userId },
    session: { id: `sess-${userId}`, userId },
  };
};

describe("POST /chat/messages integration", () => {
  it("returns 401 when unauthenticated", async () => {
    const app = createTestApp(false, {
      async *execute() {},
    });

    const response = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Olá" }),
      }),
    );

    expect(response.status).toBe(401);
  });

  it("returns 422 when message is empty or whitespace-only", async () => {
    const app = createTestApp(true, {
      async *execute() {},
    });

    const emptyResponse = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "" }),
      }),
    );

    expect(emptyResponse.status).toBe(422);

    const whitespaceResponse = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "   \n\t  " }),
      }),
    );

    expect(whitespaceResponse.status).toBe(422);
  });

  it("streams SSE events with proper headers", async () => {
    const app = createTestApp(true, {
      async *execute() {
        yield {
          type: "activity",
          activity: {
            id: "step-1",
            type: "step",
            label: "Consultando base...",
            status: "active",
          },
        };
        yield { type: "delta", content: "Olá da Spinova!" };
        yield { type: "done" };
      },
    });

    const response = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Como funciona o frete?", history: [] }),
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const text = await response.text();
    expect(text).toContain("event: activity\n");
    expect(text).toContain("event: delta\n");
    expect(text).toContain('"content":"Olá da Spinova!"');
    expect(text).toContain("event: done\n");
  });

  it("emits an SSE error event when Ollama is unavailable mid-stream", async () => {
    const app = createTestApp(true, {
      async *execute() {
        yield {
          type: "activity",
          activity: {
            id: "step-1",
            type: "step",
            label: "Consultando...",
            status: "active",
          },
        };
        throw new ChatServiceUnavailableError("Ollama offline");
      },
    });

    const response = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Oi" }),
      }),
    );

    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain("event: error\n");
    expect(text).toContain('"code":"CHAT_SERVICE_UNAVAILABLE"');
    expect(text).toContain('"message":"Ollama offline"');
  });

  it("returns 429 with Retry-After when a user exceeds the rate limit", async () => {
    const app = createTestApp(
      true,
      {
        async *execute() {
          yield { type: "delta", content: "Oi!" };
          yield { type: "done" };
        },
      },
      { max: 1, duration: 60_000 },
    );

    const first = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Oi" }),
      }),
    );
    expect(first.status).toBe(200);
    await first.text();

    const second = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Oi de novo" }),
      }),
    );
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    const body = (await second.json()) as { error: { code: string } };
    expect(body.error.code).toBe("TOO_MANY_REQUESTS");
  });

  it("isolates rate limit buckets per authenticated user", async () => {
    const resolveSession = vi.fn(createHeaderSessionResolver());
    const app = createTestApp(
      resolveSession,
      {
        async *execute({ userId }) {
          yield { type: "delta", content: `Oi ${userId}!` };
          yield { type: "done" };
        },
      },
      { max: 1, duration: 60_000 },
    );

    const postAs = (userId: string | null, message: string, forwardedFor?: string) =>
      app.handle(
        new Request("http://localhost/chat/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(userId ? { "x-test-user-id": userId } : {}),
            ...(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}),
          },
          body: JSON.stringify({ message }),
        }),
      );

    // user-A consumes their quota
    const userAFirst = await postAs("user-A", "Primeira de A");
    expect(userAFirst.status).toBe(200);
    expect(await userAFirst.text()).toContain("Oi user-A!");

    // user-B must still succeed independently of user-A
    const userBFirst = await postAs("user-B", "Primeira de B");
    expect(userBFirst.status).toBe(200);
    expect(await userBFirst.text()).toContain("Oi user-B!");

    // user-A is now rate limited
    const userASecond = await postAs("user-A", "Segunda de A");
    expect(userASecond.status).toBe(429);
    expect(Number(userASecond.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    const bodyA = (await userASecond.json()) as { error: { code: string } };
    expect(bodyA.error.code).toBe("TOO_MANY_REQUESTS");

    // user-B is also rate limited on their second request
    const userBSecond = await postAs("user-B", "Segunda de B");
    expect(userBSecond.status).toBe(429);

    // Unauthenticated request still gets 401 (not 429) even after users hit their limits
    const unauth = await postAs(null, "Sem sessão");
    expect(unauth.status).toBe(401);

    // Session resolution ran exactly once per request
    expect(resolveSession).toHaveBeenCalledTimes(5);
  });

  it("does not allow bypassing the rate limit by rotating X-Forwarded-For", async () => {
    const app = createTestApp(
      createHeaderSessionResolver(),
      {
        async *execute() {
          yield { type: "delta", content: "Oi!" };
          yield { type: "done" };
        },
      },
      { max: 1, duration: 60_000 },
    );

    const first = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-user-id": "user-A",
          "x-forwarded-for": "198.51.100.1",
        },
        body: JSON.stringify({ message: "Primeira" }),
      }),
    );
    expect(first.status).toBe(200);
    await first.text();

    const rotatedHeaderAttempt = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-user-id": "user-A",
          "x-forwarded-for": "203.0.113.99",
        },
        body: JSON.stringify({ message: "Tentativa de bypass" }),
      }),
    );
    expect(rotatedHeaderAttempt.status).toBe(429);
    const body = (await rotatedHeaderAttempt.json()) as { error: { code: string } };
    expect(body.error.code).toBe("TOO_MANY_REQUESTS");
  });

  it("does not consume or leak rate limit quota on validation errors", async () => {
    const app = createTestApp(
      createHeaderSessionResolver(),
      {
        async *execute() {
          yield { type: "delta", content: "Oi!" };
          yield { type: "done" };
        },
      },
      { max: 1, duration: 60_000 },
    );

    const invalid1 = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-user-id": "user-A",
        },
        body: JSON.stringify({ message: "" }),
      }),
    );
    expect(invalid1.status).toBe(422);

    const invalid2 = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-user-id": "user-B",
        },
        body: JSON.stringify({ message: "   " }),
      }),
    );
    expect(invalid2.status).toBe(422);

    // Valid requests still succeed for both users
    const validA = await app.handle(
      new Request("http://localhost/chat/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-user-id": "user-A",
        },
        body: JSON.stringify({ message: "Mensagem válida" }),
      }),
    );
    expect(validA.status).toBe(200);
    await validA.text();
  });
});
