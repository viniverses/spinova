import { describe, expect, it, vi } from "vitest";

import { ChatThreadNotFoundError } from "../../domain/chat.errors.ts";
import type {
  ChatRecommendedProduct,
  StoredChatMessage,
} from "../../domain/chat.types.ts";
import { ManageChatThreadsUseCase } from "./manage-chat-threads.use-case.ts";

const makeProduct = (
  overrides: Partial<ChatRecommendedProduct> = {},
): ChatRecommendedProduct => ({
  id: "prod-1",
  title: "Blonde",
  artist: { id: "art-1", name: "Frank Ocean", slug: "frank-ocean" },
  price: "266.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  stockQuantity: 11,
  inStock: true,
  isImported: true,
  genre: null,
  releaseDate: "2016-08-20",
  image: null,
  ...overrides,
});

const sampleThread = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Blonde",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:01:00.000Z",
};

const createStore = (messages: StoredChatMessage[] = []) => ({
  createThreadWithMessages: vi.fn(),
  findThreadById: vi.fn().mockResolvedValue(sampleThread),
  listThreads: vi.fn().mockResolvedValue([sampleThread]),
  deleteThread: vi.fn().mockResolvedValue(true),
  getMessages: vi.fn().mockResolvedValue(messages),
  appendMessages: vi.fn(),
  replaceMessagesFromSequence: vi.fn(),
});

describe("ManageChatThreadsUseCase", () => {
  it("hydrates persisted product snapshots with live catalog prices/stock and falls back when removed", async () => {
    const staleBlonde = makeProduct({
      id: "prod-blonde",
      price: "266.90",
      stockQuantity: 11,
      inStock: true,
    });
    const removedVinyl = makeProduct({
      id: "prod-removed",
      title: "Removed LP",
      price: "199.90",
    });
    const liveBlonde = makeProduct({
      id: "prod-blonde",
      price: "289.90",
      stockQuantity: 0,
      inStock: false,
    });

    const store = createStore([
      {
        id: "m-1",
        threadId: sampleThread.id,
        sequence: 1,
        role: "user",
        content: "Tem Blonde?",
        toolCalls: null,
        toolName: null,
        toolCallId: null,
        sources: null,
        products: null,
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      {
        id: "m-2",
        threadId: sampleThread.id,
        sequence: 2,
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: "tc-1",
            function: { name: "query_catalog", arguments: { query: "Blonde" } },
          },
        ],
        toolName: null,
        toolCallId: null,
        sources: null,
        products: null,
        createdAt: "2026-12-01T10:00:01.000Z",
      },
      {
        id: "m-3",
        threadId: sampleThread.id,
        sequence: 3,
        role: "tool",
        content: "{}",
        toolCalls: null,
        toolName: "query_catalog",
        toolCallId: "tc-1",
        sources: null,
        products: null,
        createdAt: "2026-12-01T10:00:02.000Z",
      },
      {
        id: "m-4",
        threadId: sampleThread.id,
        sequence: 4,
        role: "assistant",
        content: "Sim, temos Blonde!",
        toolCalls: null,
        toolName: null,
        toolCallId: null,
        sources: [],
        products: [staleBlonde, removedVinyl],
        createdAt: "2026-12-01T10:00:03.000Z",
      },
    ]);

    const catalog = {
      findByIds: vi.fn().mockResolvedValue([liveBlonde]),
    };

    const useCase = new ManageChatThreadsUseCase(store, catalog);
    const detail = await useCase.getThread(sampleThread.id, "user-1");

    expect(catalog.findByIds).toHaveBeenCalledTimes(1);
    expect(catalog.findByIds).toHaveBeenCalledWith([
      "prod-blonde",
      "prod-removed",
    ]);

    // Internal tool_calls + tool messages are filtered out from UI response
    expect(detail.messages).toHaveLength(2);
    expect(detail.messages[1]?.products).toEqual([liveBlonde, removedVinyl]);
    expect(detail.messages[1]?.products[0]).toMatchObject({
      price: "289.90",
      stockQuantity: 0,
      inStock: false,
    });
  });

  it("falls back to stored snapshots if live catalog hydration fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const snapshot = makeProduct();
      const store = createStore([
        {
          id: "m-1",
          threadId: sampleThread.id,
          sequence: 1,
          role: "assistant",
          content: "Aqui está!",
          toolCalls: null,
          toolName: null,
          toolCallId: null,
          sources: null,
          products: [snapshot],
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ]);
      const catalog = {
        findByIds: vi.fn().mockRejectedValue(new Error("DB timeout")),
      };

      const useCase = new ManageChatThreadsUseCase(store, catalog);
      const detail = await useCase.getThread(sampleThread.id, "user-1");

      expect(detail.messages[0]?.products).toEqual([snapshot]);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("skips catalog hydration when thread has no products and throws 404 for unknown thread", async () => {
    const store = createStore([
      {
        id: "m-1",
        threadId: sampleThread.id,
        sequence: 1,
        role: "user",
        content: "Oi!",
        toolCalls: null,
        toolName: null,
        toolCallId: null,
        sources: null,
        products: null,
        createdAt: "2026-12-01T10:00:00.000Z",
      },
    ]);
    const catalog = { findByIds: vi.fn() };
    const useCase = new ManageChatThreadsUseCase(store, catalog);

    await useCase.getThread(sampleThread.id, "user-1");
    expect(catalog.findByIds).not.toHaveBeenCalled();

    store.findThreadById.mockResolvedValueOnce(null);
    await expect(
      useCase.ensureThreadExists("missing-id", "user-1"),
    ).rejects.toBeInstanceOf(ChatThreadNotFoundError);
  });
});
