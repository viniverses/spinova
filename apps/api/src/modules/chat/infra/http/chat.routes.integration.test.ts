import { node } from "@elysia/node";
import { Elysia } from "elysia";
import { describe, expect, it } from "vitest";

import type { Options as RateLimitOptions } from "elysia-rate-limit";

import { createAuthPlugin } from "../../../../http/plugins/better-auth.ts";
import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import type { StreamChatMessage } from "../../application/use-cases/stream-chat-message.use-case.ts";
import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import { createChatRoutes } from "./chat.routes.ts";

const createTestApp = (
  authenticated: boolean,
  streamChatMessage: StreamChatMessage,
  rateLimitOptions?: Partial<RateLimitOptions>,
) => {
  const authPlugin = createAuthPlugin(async () =>
    authenticated
      ? ({
          user: { id: "user-1", email: "vinyl@spinova.com", name: "Vinícius" },
          session: { id: "sess-1" },
        } as never)
      : null,
  );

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
});
