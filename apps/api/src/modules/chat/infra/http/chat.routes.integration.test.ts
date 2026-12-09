import { node } from "@elysia/node";
import { Elysia } from "elysia";
import { describe, expect, it, vi } from "vitest";

import type { Options as RateLimitOptions } from "elysia-rate-limit";

import {
  createAuthPlugin,
  type SessionResolver,
} from "../../../../http/plugins/better-auth.ts";
import { errorHandlerPlugin } from "../../../../http/plugins/error-handler.ts";
import type { ManageChatThreads } from "../../application/use-cases/manage-chat-threads.use-case.ts";
import type { StreamChatMessage } from "../../application/use-cases/stream-chat-message.use-case.ts";
import {
  ChatServiceUnavailableError,
  ChatThreadNotFoundError,
} from "../../domain/chat.errors.ts";
import { createChatRoutes } from "./chat.routes.ts";

const createTestApp = (
  auth: boolean | SessionResolver,
  streamChatMessage: StreamChatMessage,
  rateLimitOptions?: Partial<RateLimitOptions>,
  manageChatThreads?: ManageChatThreads,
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

  return new Elysia({ adapter: node(), normalize: "typebox" })
    .use(errorHandlerPlugin)
    .use(
      createChatRoutes({
        authPlugin: createAuthPlugin(resolveSession),
        streamChatMessage,
        manageChatThreads,
        rateLimitOptions,
      }),
    );
};

const postMessage = (
  app: ReturnType<typeof createTestApp>,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) =>
  app.handle(
    new Request("http://localhost/chat/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );

describe("Chat routes integration", () => {
  it("returns 401 when unauthenticated and 422 for blank messages", async () => {
    const unauthApp = createTestApp(false, { async *execute() {} });
    expect((await postMessage(unauthApp, { message: "Olá" })).status).toBe(401);

    const authApp = createTestApp(true, { async *execute() {} });
    expect((await postMessage(authApp, { message: "" })).status).toBe(422);
    expect((await postMessage(authApp, { message: "   \n\t  " })).status).toBe(422);
  });

  it("streams SSE events and emits SSE error on mid-stream failure", async () => {
    const okApp = createTestApp(true, {
      async *execute() {
        yield {
          type: "activity",
          activity: { id: "step-1", type: "step", label: "Consultando...", status: "active" },
        };
        yield { type: "delta", content: "Olá da Spinova!" };
        yield { type: "done" };
      },
    });

    const okRes = await postMessage(okApp, { message: "Como funciona o frete?" });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toContain("text/event-stream");
    const okText = await okRes.text();
    expect(okText).toContain("event: activity\n");
    expect(okText).toContain('"content":"Olá da Spinova!"');
    expect(okText).toContain("event: done\n");

    const errApp = createTestApp(true, {
      async *execute() {
        throw new ChatServiceUnavailableError("IA offline");
      },
    });
    const errRes = await postMessage(errApp, { message: "Oi" });
    expect(errRes.status).toBe(200);
    const errText = await errRes.text();
    expect(errText).toContain("event: error\n");
    expect(errText).toContain('"code":"CHAT_SERVICE_UNAVAILABLE"');
  });

  it("enforces per-user rate limit on POST /chat/messages without leaking across users", async () => {
    const resolveSession: SessionResolver = async ({ headers }) => {
      const userId = headers.get("x-test-user-id");
      return userId ? { user: { id: userId }, session: { id: `s-${userId}`, userId } } : null;
    };

    const app = createTestApp(
      resolveSession,
      {
        async *execute({ userId }) {
          yield { type: "delta", content: `Oi ${userId}` };
          yield { type: "done" };
        },
      },
      { max: 1, duration: 60_000 },
    );

    expect((await postMessage(app, { message: "1" }, { "x-test-user-id": "user-A" })).status).toBe(200);
    expect((await postMessage(app, { message: "1" }, { "x-test-user-id": "user-B" })).status).toBe(200);

    const limited = await postMessage(app, { message: "2" }, { "x-test-user-id": "user-A" });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(((await limited.json()) as { error: { code: string } }).error.code).toBe("TOO_MANY_REQUESTS");
  });

  it("lists, reads, deletes threads and returns 404 before opening SSE for unknown threadId", async () => {
    const threadId = "11111111-1111-4111-8111-111111111111";
    const missingId = "22222222-2222-4222-8222-222222222222";
    const summary = {
      id: threadId,
      title: "Vinis mais caros",
      createdAt: "2026-12-04T20:00:00.000Z",
      updatedAt: "2026-12-04T20:01:00.000Z",
    };

    const manageChatThreads: ManageChatThreads = {
      listThreads: vi.fn().mockResolvedValue([summary]),
      getThread: vi.fn(async (id: string) => {
        if (id !== threadId) throw new ChatThreadNotFoundError();
        return {
          thread: summary,
          messages: [
            {
              id: "m-1",
              role: "user" as const,
              content: "Vinis mais caros",
              createdAt: summary.createdAt,
              sources: [],
              products: [],
            },
          ],
        };
      }),
      deleteThread: vi.fn(async (id: string) => {
        if (id !== threadId) throw new ChatThreadNotFoundError();
      }),
    };

    const executeMock = vi.fn(async function* (input: { threadId?: string }) {
      if (input.threadId && input.threadId !== threadId) {
        throw new ChatThreadNotFoundError();
      }
      yield { type: "delta" as const, content: "ok" };
      yield { type: "done" as const };
    });

    const app = createTestApp(true, { execute: executeMock }, undefined, manageChatThreads);

    const listRes = await app.handle(new Request("http://localhost/chat/threads?limit=5"));
    expect(listRes.status).toBe(200);
    expect(manageChatThreads.listThreads).toHaveBeenCalledWith("user-1", 5);

    const getRes = await app.handle(new Request(`http://localhost/chat/threads/${threadId}`));
    expect(getRes.status).toBe(200);

    const missingGet = await app.handle(new Request(`http://localhost/chat/threads/${missingId}`));
    expect(missingGet.status).toBe(404);

    const regenRes = await postMessage(app, {
      threadId,
      message: "Vinis mais caros",
      regenerate: true,
    });
    expect(regenRes.status).toBe(200);
    await regenRes.text();
    expect(executeMock).toHaveBeenCalledWith(
      { userId: "user-1", threadId, message: "Vinis mais caros", regenerate: true },
      expect.any(AbortSignal),
    );

    const missingPost = await postMessage(app, { threadId: missingId, message: "Oi" });
    expect(missingPost.status).toBe(404);
    expect(missingPost.headers.get("content-type")).not.toContain("text/event-stream");

    const delRes = await app.handle(
      new Request(`http://localhost/chat/threads/${threadId}`, { method: "DELETE" }),
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true });
  });
});
