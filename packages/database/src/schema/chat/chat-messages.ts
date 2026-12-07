import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { chatThreads } from "./chat-threads.ts";

export type ChatMessageRole = "user" | "assistant" | "tool";

export interface StoredChatToolCall {
  id?: string;
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface StoredChatSource {
  id: string;
  title: string;
  domain?: string;
  helpTopicId?: string;
}

export interface StoredChatProduct {
  id: string;
  albumId?: string;
  title: string;
  artist: { id: string; name: string; slug: string };
  sku?: string;
  price: string;
  compareAtPrice: string | null;
  currency?: "BRL";
  edition: "standard" | "deluxe" | "colored";
  format: "vinyl" | "cd" | "cassette";
  stockQuantity: number;
  inStock: boolean;
  isImported: boolean;
  genre: string | null;
  releaseDate: string | null;
  description?: string | null;
  image: { url: string; altText: string | null } | null;
}

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => chatThreads.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    role: text("role").$type<ChatMessageRole>().notNull(),
    content: text("content").notNull().default(""),
    toolCalls: jsonb("tool_calls").$type<StoredChatToolCall[] | null>(),
    toolName: text("tool_name"),
    toolCallId: text("tool_call_id"),
    sources: jsonb("sources").$type<StoredChatSource[] | null>(),
    products: jsonb("products").$type<StoredChatProduct[] | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("chat_messages_thread_sequence_uidx").on(
      table.threadId,
      table.sequence,
    ),
    index("chat_messages_thread_created_idx").on(
      table.threadId,
      table.createdAt,
    ),
    check(
      "chat_messages_role_check",
      sql`${table.role} IN ('user', 'assistant', 'tool')`,
    ),
  ],
);

export type ChatMessageRow = typeof chatMessages.$inferSelect;
export type NewChatMessageRow = typeof chatMessages.$inferInsert;
