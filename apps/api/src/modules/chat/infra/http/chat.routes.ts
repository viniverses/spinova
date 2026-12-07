import { Elysia } from "elysia";

import type { AuthPlugin } from "../../../../http/plugins/better-auth.ts";
import { createDomainErrorMapper } from "../../../../http/plugins/domain-error-mapper.ts";
import {
  RATE_LIMIT_PRESETS,
  userRateLimit,
  type RateLimitConfig,
} from "../../../../http/plugins/rate-limit.ts";
import { createSseResponse } from "../../../../http/sse.ts";
import type { ManageChatThreads } from "../../application/use-cases/manage-chat-threads.use-case.ts";
import type { StreamChatMessage } from "../../application/use-cases/stream-chat-message.use-case.ts";
import { ChatThreadNotFoundError } from "../../domain/chat.errors.ts";
import {
  ChatMessageRequestSchema,
  ChatThreadDeleteResponseSchema,
  ChatThreadDetailResponseSchema,
  ChatThreadIdParamsSchema,
  ChatThreadListQuerySchema,
  ChatThreadListResponseSchema,
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  TooManyRequestsResponseSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
} from "./chat.schemas.ts";

export interface ChatRoutesDependencies {
  authPlugin: AuthPlugin;
  streamChatMessage: StreamChatMessage;
  manageChatThreads?: ManageChatThreads;
  rateLimitOptions?: RateLimitConfig;
  threadRateLimitOptions?: RateLimitConfig;
}

export const createChatRoutes = (deps: ChatRoutesDependencies) => {
  const chatDomainErrors = createDomainErrorMapper("chat-domain-errors", [
    { errorType: ChatThreadNotFoundError, status: 404 },
  ]);

  const app = new Elysia({
    prefix: "/chat",
    name: "chat-routes",
    normalize: "typebox",
  })
    .use(chatDomainErrors)
    .use(deps.authPlugin)
    .guard({ auth: true });

  if (deps.manageChatThreads) {
    const threads = deps.manageChatThreads;

    app.guard({}, (scoped) =>
      scoped
        .use(
          userRateLimit({
            ...RATE_LIMIT_PRESETS.chatThreads,
            ...deps.threadRateLimitOptions,
          }),
        )
        .get(
          "/threads",
          async ({ user, query }) => {
            const list = await threads.listThreads(user.id, query.limit);
            return { threads: list };
          },
          {
            query: ChatThreadListQuerySchema,
            response: {
              200: ChatThreadListResponseSchema,
              401: UnauthorizedResponseSchema,
              422: ValidationErrorResponseSchema,
              429: TooManyRequestsResponseSchema,
              500: InternalServerErrorResponseSchema,
            },
            detail: {
              operationId: "listChatThreads",
              summary: "List authenticated user's chat threads",
              tags: ["Chat"],
            },
          },
        )
        .get(
          "/threads/:threadId",
          async ({ user, params }) =>
            threads.getThread(params.threadId, user.id),
          {
            params: ChatThreadIdParamsSchema,
            response: {
              200: ChatThreadDetailResponseSchema,
              401: UnauthorizedResponseSchema,
              404: NotFoundResponseSchema,
              422: ValidationErrorResponseSchema,
              429: TooManyRequestsResponseSchema,
              500: InternalServerErrorResponseSchema,
            },
            detail: {
              operationId: "getChatThread",
              summary: "Get a chat thread and its UI messages",
              tags: ["Chat"],
            },
          },
        )
        .delete(
          "/threads/:threadId",
          async ({ user, params }) => {
            await threads.deleteThread(params.threadId, user.id);
            return { deleted: true };
          },
          {
            params: ChatThreadIdParamsSchema,
            response: {
              200: ChatThreadDeleteResponseSchema,
              401: UnauthorizedResponseSchema,
              404: NotFoundResponseSchema,
              422: ValidationErrorResponseSchema,
              429: TooManyRequestsResponseSchema,
              500: InternalServerErrorResponseSchema,
            },
            detail: {
              operationId: "deleteChatThread",
              summary: "Delete a chat thread owned by the authenticated user",
              tags: ["Chat"],
            },
          },
        ),
    );
  }

  return app.guard({}, (scoped) =>
    scoped
      .use(
        userRateLimit({
          ...RATE_LIMIT_PRESETS.chat,
          ...deps.rateLimitOptions,
        }),
      )
      .post(
        "/messages",
        async ({ user, body, request }) => {
          if (body.threadId && deps.manageChatThreads) {
            await deps.manageChatThreads.ensureThreadExists(
              body.threadId,
              user.id,
            );
          }

          return createSseResponse(
            (signal) =>
              deps.streamChatMessage.execute(
                {
                  userId: user.id,
                  threadId: body.threadId,
                  message: body.message.trim(),
                  regenerate: body.regenerate,
                },
                signal,
              ),
            request.signal,
            "Não foi possível concluir a resposta do assistente agora.",
          );
        },
        {
          body: ChatMessageRequestSchema,
          response: {
            401: UnauthorizedResponseSchema,
            404: NotFoundResponseSchema,
            422: ValidationErrorResponseSchema,
            429: TooManyRequestsResponseSchema,
            500: InternalServerErrorResponseSchema,
          },
          detail: {
            operationId: "streamChatMessage",
            summary: "Stream AI Curator chat response (SSE)",
            description:
              "Runs 100% tool-calling stateful RAG over Spinova help docs, live catalog, and user history, then streams AI responses as `text/event-stream` (`thread`, `activity`, `sources`, `products`, `delta`, `done`, `error`).",
            tags: ["Chat"],
          },
        },
      ),
  );
};
