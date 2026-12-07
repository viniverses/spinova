import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@spinova/database";
import { ChatThreadNotFoundError } from "../../domain/chat.errors.ts";
import { DrizzleChatThreadRepository } from "./drizzle-chat-thread.repository.ts";

vi.mock("@spinova/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@spinova/database")>();
  return {
    ...actual,
    db: {
      insert: vi.fn(),
      select: vi.fn(),
      delete: vi.fn(),
      update: vi.fn(),
      transaction: vi.fn(),
    },
  };
});

describe("DrizzleChatThreadRepository", () => {
  let repository: DrizzleChatThreadRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    repository = new DrizzleChatThreadRepository();
  });

  it("atomically creates a thread with sequenced messages in createThreadWithMessages", async () => {
    const now = new Date("2026-12-06T12:00:00.000Z");
    const insertedValues: unknown[] = [];

    const tx = {
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: unknown) => {
          insertedValues.push(vals);
          return {
            returning: vi.fn().mockResolvedValue([
              {
                id: "11111111-1111-4111-8111-111111111111",
                title: "Mais baratos",
                createdAt: now,
                updatedAt: now,
              },
            ]),
          };
        }),
      })),
    };

    vi.mocked(db.transaction).mockImplementation(async (callback) =>
      callback(tx as never),
    );

    const thread = await repository.createThreadWithMessages({
      userId: "user-1",
      title: "Mais baratos",
      messages: [
        { role: "user", content: "Mais baratos?" },
        { role: "assistant", content: "BEST por R$ 184,90." },
      ],
    });

    expect(thread).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      title: "Mais baratos",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    expect(tx.insert).toHaveBeenCalledTimes(2);
    expect(insertedValues[1]).toEqual([
      expect.objectContaining({ sequence: 1, role: "user" }),
      expect.objectContaining({ sequence: 2, role: "assistant" }),
    ]);
  });

  it("replaces messages from fromSequence when expectedLastSequence matches, and safely appends if concurrent writes occurred", async () => {
    const buildTx = (threadExists: boolean, maxSeq: number) => {
      let selectCall = 0;
      const inserted: unknown[] = [];
      const deleteWhere = vi.fn().mockResolvedValue(undefined);
      const tx = {
        select: vi.fn().mockImplementation(() => {
          selectCall += 1;
          if (selectCall === 1) {
            return {
              from: vi.fn().mockReturnThis(),
              where: vi.fn().mockReturnThis(),
              for: vi.fn().mockReturnThis(),
              limit: vi
                .fn()
                .mockResolvedValue(threadExists ? [{ id: "t-1" }] : []),
            };
          }
          return {
            from: vi.fn().mockReturnThis(),
            where: vi.fn().mockResolvedValue([{ maxSeq }]),
          };
        }),
        delete: vi.fn().mockReturnValue({ where: deleteWhere }),
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockImplementation((vals: unknown) => {
            inserted.push(vals);
            return Promise.resolve(undefined);
          }),
        }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(undefined),
          }),
        }),
      };
      return { tx, deleteWhere, inserted };
    };

    // Case 1: matching expectedLastSequence -> deletes from sequence 5 and re-inserts at 5..6
    const matching = buildTx(true, 8);
    vi.mocked(db.transaction).mockImplementationOnce(async (cb) =>
      cb(matching.tx as never),
    );
    await repository.replaceMessagesFromSequence({
      threadId: "t-1",
      userId: "user-1",
      fromSequence: 5,
      expectedLastSequence: 8,
      messages: [
        { role: "user", content: "Retry" },
        { role: "assistant", content: "Nova resposta" },
      ],
    });
    expect(matching.tx.delete).toHaveBeenCalledTimes(1);
    expect(matching.inserted[0]).toEqual([
      expect.objectContaining({ sequence: 5, role: "user" }),
      expect.objectContaining({ sequence: 6, role: "assistant" }),
    ]);

    // Case 2: concurrent write moved maxSeq to 12 -> does NOT delete, safely appends at 13..14
    const concurrent = buildTx(true, 12);
    vi.mocked(db.transaction).mockImplementationOnce(async (cb) =>
      cb(concurrent.tx as never),
    );
    await repository.replaceMessagesFromSequence({
      threadId: "t-1",
      userId: "user-1",
      fromSequence: 5,
      expectedLastSequence: 8,
      messages: [
        { role: "user", content: "Retry" },
        { role: "assistant", content: "Nova resposta" },
      ],
    });
    expect(concurrent.tx.delete).not.toHaveBeenCalled();
    expect(concurrent.inserted[0]).toEqual([
      expect.objectContaining({ sequence: 13, role: "user" }),
      expect.objectContaining({ sequence: 14, role: "assistant" }),
    ]);

    // Case 3: thread does not exist / not owned -> throws ChatThreadNotFoundError
    const missing = buildTx(false, 0);
    vi.mocked(db.transaction).mockImplementationOnce(async (cb) =>
      cb(missing.tx as never),
    );
    await expect(
      repository.replaceMessagesFromSequence({
        threadId: "t-missing",
        userId: "user-1",
        fromSequence: 1,
        expectedLastSequence: 4,
        messages: [{ role: "user", content: "Oi" }],
      }),
    ).rejects.toBeInstanceOf(ChatThreadNotFoundError);
  });
});
