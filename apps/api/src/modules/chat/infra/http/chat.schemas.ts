import { t as Type } from "elysia";

import {
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  TooManyRequestsResponseSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
} from "../../../../http/schemas/error.schemas.ts";

export const ChatRoleSchema = Type.Union(
  [Type.Literal("user"), Type.Literal("assistant")],
  {
    description: "Author role of a chat message.",
  },
);

export const ChatMessageRequestSchema = Type.Object(
  {
    threadId: Type.Optional(
      Type.String({
        format: "uuid",
        description:
          "Existing chat thread ID. Omit to start a new stateful conversation thread.",
      }),
    ),
    message: Type.String({
      minLength: 1,
      maxLength: 2000,
      pattern: "\\S",
      description: "The user's message to the Spinova AI Curator.",
    }),
    regenerate: Type.Optional(
      Type.Boolean({
        description:
          "When true on an existing thread, regenerates and replaces the last persisted turn instead of appending a duplicate turn.",
      }),
    ),
  },
  {
    description: "Payload for sending a chat message.",
  },
);

export const ChatThreadIdParamsSchema = Type.Object({
  threadId: Type.String({
    format: "uuid",
    description: "Chat thread UUID.",
  }),
});

export const ChatThreadListQuerySchema = Type.Object({
  limit: Type.Optional(
    Type.Numeric({
      minimum: 1,
      maximum: 50,
      description: "Maximum number of threads to return (1-50, default 20).",
    }),
  ),
});

export const ChatSourceSchema = Type.Object({
  id: Type.String(),
  title: Type.String(),
  domain: Type.Optional(Type.String()),
  helpTopicId: Type.Optional(Type.String()),
});

export const ChatRecommendedProductSchema = Type.Object({
  id: Type.String(),
  albumId: Type.Optional(Type.String()),
  title: Type.String(),
  artist: Type.Object({
    id: Type.String(),
    name: Type.String(),
    slug: Type.String(),
  }),
  sku: Type.Optional(Type.String()),
  price: Type.String(),
  compareAtPrice: Type.Union([Type.String(), Type.Null()]),
  currency: Type.Optional(Type.Literal("BRL")),
  edition: Type.Union([
    Type.Literal("standard"),
    Type.Literal("deluxe"),
    Type.Literal("colored"),
  ]),
  format: Type.Union([
    Type.Literal("vinyl"),
    Type.Literal("cd"),
    Type.Literal("cassette"),
  ]),
  stockQuantity: Type.Number(),
  inStock: Type.Boolean(),
  isImported: Type.Boolean(),
  genre: Type.Union([Type.String(), Type.Null()]),
  releaseDate: Type.Union([Type.String(), Type.Null()]),
  description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  image: Type.Union([
    Type.Object({
      url: Type.String(),
      altText: Type.Union([Type.String(), Type.Null()]),
    }),
    Type.Null(),
  ]),
});

export const ChatThreadSummarySchema = Type.Object({
  id: Type.String(),
  title: Type.Union([Type.String(), Type.Null()]),
  createdAt: Type.String(),
  updatedAt: Type.String(),
});

export const ChatThreadListResponseSchema = Type.Object({
  threads: Type.Array(ChatThreadSummarySchema),
});

export const ChatThreadDetailResponseSchema = Type.Object({
  thread: ChatThreadSummarySchema,
  messages: Type.Array(
    Type.Object({
      id: Type.String(),
      role: ChatRoleSchema,
      content: Type.String(),
      createdAt: Type.String(),
      sources: Type.Array(ChatSourceSchema),
      products: Type.Array(ChatRecommendedProductSchema),
    }),
  ),
});

export const ChatThreadDeleteResponseSchema = Type.Object({
  deleted: Type.Boolean(),
});

export {
  InternalServerErrorResponseSchema,
  NotFoundResponseSchema,
  TooManyRequestsResponseSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
};
