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
import type {
  ChatStreamEvent,
  SendChatMessageInput,
} from "../../domain/chat.types.ts";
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

const CHAT_SSE_FALLBACK_ERROR =
  "Unable to complete the assistant response right now.";

const createChatStreamResponse = async (
  streamChatMessage: StreamChatMessage,
  input: SendChatMessageInput,
  requestSignal: AbortSignal,
): Promise<Response> => {
  if (!input.threadId) {
    return createSseResponse(
      (signal) => streamChatMessage.execute(input, signal),
      requestSignal,
      CHAT_SSE_FALLBACK_ERROR,
    );
  }

  const abortController = new AbortController();
  const forwardAbort = () => abortController.abort();
  if (requestSignal.aborted) {
    abortController.abort();
  } else {
    requestSignal.addEventListener("abort", forwardAbort, { once: true });
  }

  const generator = streamChatMessage.execute(input, abortController.signal);
  let first: IteratorResult<ChatStreamEvent, void>;
  try {
    first = await generator.next();
  } catch (error) {
    requestSignal.removeEventListener("abort", forwardAbort);
    throw error;
  }

  return createSseResponse(
    async function* (signal) {
      if (signal.aborted) {
        abortController.abort();
      } else {
        signal.addEventListener("abort", forwardAbort, { once: true });
      }

      try {
        if (!first.done) {
          yield first.value;
          yield* generator;
        }
      } finally {
        requestSignal.removeEventListener("abort", forwardAbort);
        signal.removeEventListener("abort", forwardAbort);
        await generator.return();
      }
    },
    requestSignal,
    CHAT_SSE_FALLBACK_ERROR,
  );
};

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
        async ({ user, body, request }) =>
          createChatStreamResponse(
            deps.streamChatMessage,
            {
              userId: user.id,
              threadId: body.threadId,
              message: body.message.trim(),
              regenerate: body.regenerate,
            },
            request.signal,
          ),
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
