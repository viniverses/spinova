import { t as Type } from "elysia";

import {
  InternalServerErrorResponseSchema,
  TooManyRequestsResponseSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
} from "../../../../http/schemas/error.schemas.ts";

export const ChatRoleSchema = Type.Union(
  [Type.Literal("user"), Type.Literal("assistant")],
  {
    description: "Author role of a chat history entry.",
  },
);

export const ChatHistoryEntrySchema = Type.Object({
  role: ChatRoleSchema,
  content: Type.String({ minLength: 1, maxLength: 8000, pattern: "\\S" }),
});

export const ChatMessageRequestSchema = Type.Object(
  {
    message: Type.String({
      minLength: 1,
      maxLength: 2000,
      pattern: "\\S",
      description: "The user's message to the Spinova AI Curator.",
    }),
    history: Type.Optional(
      Type.Array(ChatHistoryEntrySchema, {
        maxItems: 20,
        description: "Recent conversation turns for multi-turn context.",
      }),
    ),
  },
  {
    description: "Payload for sending a chat message.",
  },
);

export {
  InternalServerErrorResponseSchema,
  TooManyRequestsResponseSchema,
  UnauthorizedResponseSchema,
  ValidationErrorResponseSchema,
};
