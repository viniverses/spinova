import { chatMessages, chatThreads, db } from "@spinova/database";
import { and, asc, desc, eq, gte, sql } from "@spinova/database/query";

import { RepositoryError } from "../../../../database/errors/repository.ts";
import type { DatabaseTransaction } from "../../../../database/transaction.ts";
import type { ChatThreadStorePort } from "../../application/chat.ports.ts";
import { ChatThreadNotFoundError } from "../../domain/chat.errors.ts";
import type {
  AppendChatMessageInput,
  ChatThreadSummary,
  StoredChatMessage,
} from "../../domain/chat.types.ts";

const DEFAULT_THREAD_LIST_LIMIT = 20;
const MAX_THREAD_LIST_LIMIT = 50;

const mapThreadSummary = (row: {
  id: string;
  title: string | null;
  createdAt: Date;
  updatedAt: Date;
}): ChatThreadSummary => ({
  id: row.id,
  title: row.title,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const mapMessagesForInsert = (
  threadId: string,
  baseSequence: number,
  messages: AppendChatMessageInput[],
  createdAt: Date,
) =>
  messages.map((msg, idx) => ({
    threadId,
    sequence: baseSequence + idx + 1,
    role: msg.role,
    content: msg.content,
    toolCalls: msg.toolCalls ?? null,
    toolName: msg.toolName ?? null,
    toolCallId: msg.toolCallId ?? null,
    sources: msg.sources ?? null,
    products: msg.products ?? null,
    createdAt,
  }));

export class DrizzleChatThreadRepository implements ChatThreadStorePort {
  private async writeTurnMessagesInTx(
    tx: DatabaseTransaction,
    input: {
      threadId: string;
      userId: string;
      messages: AppendChatMessageInput[];
      replaceRange?: { fromSequence: number; expectedLastSequence: number };
    },
  ): Promise<void> {
    const [thread] = await tx
      .select({ id: chatThreads.id })
      .from(chatThreads)
      .where(
        and(
          eq(chatThreads.id, input.threadId),
          eq(chatThreads.userId, input.userId),
        ),
      )
      .for("update")
      .limit(1);

    if (!thread) {
      throw new ChatThreadNotFoundError();
    }

    const [seqRow] = await tx
      .select({
        maxSeq: sql<number>`coalesce(max(${chatMessages.sequence}), 0)`,
      })
      .from(chatMessages)
      .where(eq(chatMessages.threadId, input.threadId));

    let baseSequence = Number(seqRow?.maxSeq ?? 0);

    if (
      input.replaceRange &&
      baseSequence === input.replaceRange.expectedLastSequence &&
      input.replaceRange.fromSequence >= 1 &&
      input.replaceRange.fromSequence <= baseSequence
    ) {
      await tx
        .delete(chatMessages)
        .where(
          and(
            eq(chatMessages.threadId, input.threadId),
            gte(chatMessages.sequence, input.replaceRange.fromSequence),
          ),
        );
      baseSequence = Math.max(0, input.replaceRange.fromSequence - 1);
    }

    const now = new Date();
    await tx
      .insert(chatMessages)
      .values(
        mapMessagesForInsert(input.threadId, baseSequence, input.messages, now),
      );

    await tx
      .update(chatThreads)
      .set({ updatedAt: now })
      .where(eq(chatThreads.id, input.threadId));
  }

  async createThreadWithMessages(input: {
    userId: string;
    title?: string | null;
    messages: AppendChatMessageInput[];
  }): Promise<ChatThreadSummary> {
    try {
      return await db.transaction(async (tx) => {
        const now = new Date();
        const [row] = await tx
          .insert(chatThreads)
          .values({
            userId: input.userId,
            title: input.title ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .returning({
            id: chatThreads.id,
            title: chatThreads.title,
            createdAt: chatThreads.createdAt,
            updatedAt: chatThreads.updatedAt,
          });

        if (!row) {
          throw new Error("Insert into chat_threads returned no row");
        }

        if (input.messages.length > 0) {
          await tx
            .insert(chatMessages)
            .values(mapMessagesForInsert(row.id, 0, input.messages, now));
        }

        return mapThreadSummary(row);
      });
    } catch (error) {
      throw new RepositoryError(
        "createThreadWithMessages",
        "chat_threads",
        error,
      );
    }
  }

  async findThreadById(
    threadId: string,
    userId: string,
  ): Promise<ChatThreadSummary | null> {
    try {
      const [row] = await db
        .select({
          id: chatThreads.id,
          title: chatThreads.title,
          createdAt: chatThreads.createdAt,
          updatedAt: chatThreads.updatedAt,
        })
        .from(chatThreads)
        .where(
          and(eq(chatThreads.id, threadId), eq(chatThreads.userId, userId)),
        )
        .limit(1);

      return row ? mapThreadSummary(row) : null;
    } catch (error) {
      throw new RepositoryError("findThreadById", "chat_threads", error);
    }
  }

  async listThreads(
    userId: string,
    limit = DEFAULT_THREAD_LIST_LIMIT,
  ): Promise<ChatThreadSummary[]> {
    const safeLimit = Math.max(
      1,
      Math.min(MAX_THREAD_LIST_LIMIT, Math.round(limit)),
    );

    try {
      const rows = await db
        .select({
          id: chatThreads.id,
          title: chatThreads.title,
          createdAt: chatThreads.createdAt,
          updatedAt: chatThreads.updatedAt,
        })
        .from(chatThreads)
        .where(eq(chatThreads.userId, userId))
        .orderBy(desc(chatThreads.updatedAt))
        .limit(safeLimit);

      return rows.map(mapThreadSummary);
    } catch (error) {
      throw new RepositoryError("listThreads", "chat_threads", error);
    }
  }

  async deleteThread(threadId: string, userId: string): Promise<boolean> {
    try {
      const deleted = await db
        .delete(chatThreads)
        .where(
          and(eq(chatThreads.id, threadId), eq(chatThreads.userId, userId)),
        )
        .returning({ id: chatThreads.id });

      return deleted.length > 0;
    } catch (error) {
      throw new RepositoryError("deleteThread", "chat_threads", error);
    }
  }

  async getMessages(
    threadId: string,
    userId: string,
  ): Promise<StoredChatMessage[]> {
    try {
      const rows = await db
        .select({
          id: chatMessages.id,
          threadId: chatMessages.threadId,
          sequence: chatMessages.sequence,
          role: chatMessages.role,
          content: chatMessages.content,
          toolCalls: chatMessages.toolCalls,
          toolName: chatMessages.toolName,
          toolCallId: chatMessages.toolCallId,
          sources: chatMessages.sources,
          products: chatMessages.products,
          createdAt: chatMessages.createdAt,
        })
        .from(chatMessages)
        .innerJoin(chatThreads, eq(chatMessages.threadId, chatThreads.id))
        .where(
          and(
            eq(chatMessages.threadId, threadId),
            eq(chatThreads.userId, userId),
          ),
        )
        .orderBy(asc(chatMessages.sequence));

      return rows.map((row) => ({
        id: row.id,
        threadId: row.threadId,
        sequence: row.sequence,
        role: row.role,
        content: row.content,
        toolCalls: row.toolCalls ?? null,
        toolName: row.toolName ?? null,
        toolCallId: row.toolCallId ?? null,
        sources: row.sources ?? null,
        products: row.products ?? null,
        createdAt: row.createdAt.toISOString(),
      }));
    } catch (error) {
      throw new RepositoryError("getMessages", "chat_messages", error);
    }
  }

  async appendMessages(input: {
    threadId: string;
    userId: string;
    messages: AppendChatMessageInput[];
  }): Promise<void> {
    if (input.messages.length === 0) return;

    try {
      await db.transaction((tx) => this.writeTurnMessagesInTx(tx, input));
    } catch (error) {
      if (error instanceof ChatThreadNotFoundError) throw error;
      throw new RepositoryError("appendMessages", "chat_messages", error);
    }
  }

  async replaceMessagesFromSequence(input: {
    threadId: string;
    userId: string;
    fromSequence: number;
    expectedLastSequence: number;
    messages: AppendChatMessageInput[];
  }): Promise<void> {
    if (input.messages.length === 0) return;

    try {
      await db.transaction((tx) =>
        this.writeTurnMessagesInTx(tx, {
          threadId: input.threadId,
          userId: input.userId,
          messages: input.messages,
          replaceRange: {
            fromSequence: input.fromSequence,
            expectedLastSequence: input.expectedLastSequence,
          },
        }),
      );
    } catch (error) {
      if (error instanceof ChatThreadNotFoundError) throw error;
      throw new RepositoryError(
        "replaceMessagesFromSequence",
        "chat_messages",
        error,
      );
    }
  }
}
