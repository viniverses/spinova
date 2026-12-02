import { Elysia } from "elysia";

import type { AuthPlugin } from "../../../../http/plugins/better-auth.ts";
import {
  RATE_LIMIT_PRESETS,
  userRateLimit,
  type RateLimitConfig,
} from "../../../../http/plugins/rate-limit.ts";
import { createSseResponse } from "../../../../http/sse.ts";
import type { StreamChatMessage } from "../../application/use-cases/stream-chat-message.use-case.ts";
import {
  ChatMessageRequestSchema,
  InternalServerErrorResponseSchema,
  TooManyRequestsResponseSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
} from "./chat.schemas.ts";

export interface ChatRoutesDependencies {
  authPlugin: AuthPlugin;
  streamChatMessage: StreamChatMessage;
  rateLimitOptions?: RateLimitConfig;
  maxConcurrentPerUser?: number;
}

const DEFAULT_MAX_CONCURRENT_PER_USER = 2;

export const createChatRoutes = (deps: ChatRoutesDependencies) => {
  const maxConcurrentPerUser =
    deps.maxConcurrentPerUser ?? DEFAULT_MAX_CONCURRENT_PER_USER;
  const activeStreamsByUser = new Map<string, number>();

  return new Elysia({
    prefix: "/chat",
    name: "chat-routes",
    normalize: "typebox",
  })
    .use(deps.authPlugin)
    .guard({ auth: true })
    .use(
      userRateLimit({
        ...RATE_LIMIT_PRESETS.chat,
        ...deps.rateLimitOptions,
      }),
    )
    .post(
      "/messages",
      ({ user, body, request, status, set }) => {
        const activeCount = activeStreamsByUser.get(user.id) ?? 0;
        if (activeCount >= maxConcurrentPerUser) {
          set.headers["retry-after"] = "2";
          return status(429, {
            error: {
              code: "TOO_MANY_REQUESTS",
              message:
                "Você já tem respostas do assistente em andamento. Aguarde concluir para enviar outra.",
            },
          });
        }

        activeStreamsByUser.set(user.id, activeCount + 1);
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          const remaining = (activeStreamsByUser.get(user.id) ?? 1) - 1;
          if (remaining <= 0) activeStreamsByUser.delete(user.id);
          else activeStreamsByUser.set(user.id, remaining);
        };

        return createSseResponse(
          async function* (signal) {
            try {
              yield* deps.streamChatMessage.execute(
                {
                  userId: user.id,
                  message: body.message.trim(),
                  history: body.history ?? [],
                },
                signal,
              );
            } finally {
              release();
            }
          },
          request.signal,
          "Não foi possível concluir a resposta do assistente agora.",
        );
      },
      {
        body: ChatMessageRequestSchema,
        response: {
          401: UnauthorizedResponseSchema,
          422: ValidationErrorResponseSchema,
          429: TooManyRequestsResponseSchema,
          500: InternalServerErrorResponseSchema,
        },
        detail: {
          operationId: "streamChatMessage",
          summary: "Stream AI Curator chat response (SSE)",
          description:
            "Runs RAG retrieval over Spinova help docs, live catalog, and user history, then streams Ollama responses as `text/event-stream` (`activity`, `sources`, `products`, `delta`, `done`, `error`).",
          tags: ["Chat"],
        },
      },
    );
};
