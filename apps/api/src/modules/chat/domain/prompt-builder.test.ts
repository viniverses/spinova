import { describe, expect, it } from "vitest";

import type { StoredChatMessage } from "./chat.types.ts";
import { buildStatefulCuratorMessages } from "./prompt-builder.ts";

const makeTurn = (
  turnIdx: number,
  options: { toolContent?: string; assistantContent?: string } = {},
): StoredChatMessage[] => {
  const seqBase = turnIdx * 4;
  return [
    {
      id: `u-${turnIdx}`,
      threadId: "t-1",
      sequence: seqBase + 1,
      role: "user",
      content: `Pergunta ${turnIdx + 1}`,
      toolCalls: null,
      toolName: null,
      toolCallId: null,
      sources: null,
      products: null,
      createdAt: "2026-12-04T20:00:00.000Z",
    },
    {
      id: `at-${turnIdx}`,
      threadId: "t-1",
      sequence: seqBase + 2,
      role: "assistant",
      content: "",
      toolCalls: [
        {
          id: `tc-${turnIdx}`,
          function: {
            name: "query_catalog",
            arguments: { sortBy: "price_desc", format: "vinyl", limit: 5 },
          },
        },
      ],
      toolName: null,
      toolCallId: null,
      sources: null,
      products: null,
      createdAt: "2026-12-04T20:00:01.000Z",
    },
    {
      id: `t-${turnIdx}`,
      threadId: "t-1",
      sequence: seqBase + 3,
      role: "tool",
      content:
        options.toolContent ??
        '{"totalReturned":5,"products":[{"title":"Pang","artist":"Caroline Polachek","priceBrl":"R$ 279,90"}]}',
      toolCalls: null,
      toolName: "query_catalog",
      toolCallId: `tc-${turnIdx}`,
      sources: null,
      products: null,
      createdAt: "2026-12-04T20:00:02.000Z",
    },
    {
      id: `a-${turnIdx}`,
      threadId: "t-1",
      sequence: seqBase + 4,
      role: "assistant",
      content: options.assistantContent ?? `Resposta ${turnIdx + 1}`,
      toolCalls: null,
      toolName: null,
      toolCallId: null,
      sources: null,
      products: null,
      createdAt: "2026-12-04T20:00:03.000Z",
    },
  ];
};

describe("buildStatefulCuratorMessages", () => {
  it("builds [system, user] messages with Spinova scope when thread is empty", () => {
    const messages = buildStatefulCuratorMessages({
      message: "Quais os 5 vinis mais caros?",
      storedMessages: [],
    });

    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("Spinova AI Curator");
    expect(messages[0]?.content).toContain("query_catalog");
    expect(messages[0]?.content).toContain("search_store_help");
    expect(messages[1]).toEqual({
      role: "user",
      content: "Quais os 5 vinis mais caros?",
    });
  });

  it("replays full user -> assistant(tool_calls) -> tool -> assistant for the most recent turn", () => {
    const stored = makeTurn(0, {
      toolContent: '{"totalReturned":5,"products":[{"title":"Pang"}]}',
      assistantContent: "Os 5 vinis mais caros começam em R$ 279,90 com Pang.",
    });

    const messages = buildStatefulCuratorMessages({
      message: "E os 5 mais baratos?",
      storedMessages: stored,
    });

    expect(messages).toHaveLength(6);
    expect(messages[0]?.role).toBe("system");
    expect(messages[1]).toEqual({
      role: "user",
      content: "Pergunta 1",
    });
    expect(messages[2]).toEqual({
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "tc-0",
          function: {
            name: "query_catalog",
            arguments: { sortBy: "price_desc", format: "vinyl", limit: 5 },
          },
        },
      ],
    });
    expect(messages[3]).toEqual({
      role: "tool",
      tool_name: "query_catalog",
      tool_call_id: "tc-0",
      content: '{"totalReturned":5,"products":[{"title":"Pang"}]}',
    });
    expect(messages[4]).toEqual({
      role: "assistant",
      content: "Os 5 vinis mais caros começam em R$ 279,90 com Pang.",
    });
    expect(messages[5]).toEqual({
      role: "user",
      content: "E os 5 mais baratos?",
    });
  });

  it("compacts tool payloads on older turns while preserving full detail on the latest completed turn", () => {
    const stored = [
      ...makeTurn(0, {
        toolContent: JSON.stringify({
          totalReturned: 5,
          query: "SZA",
          products: [{ title: "SOS", priceBrl: "R$ 249,90" }],
        }),
      }),
      ...makeTurn(1, {
        toolContent: '{"totalReturned":2,"products":[{"title":"BEST"}]}',
      }),
    ];

    const messages = buildStatefulCuratorMessages({
      message: "Qual tem mais estoque?",
      storedMessages: stored,
    });

    const toolMsgs = messages.filter((m) => m.role === "tool");
    expect(toolMsgs).toHaveLength(2);

    const olderToolPayload = JSON.parse(toolMsgs[0]!.content) as Record<
      string,
      unknown
    >;
    expect(olderToolPayload).toMatchObject({
      compacted: true,
      totalReturned: 5,
      query: "SZA",
    });
    expect(olderToolPayload).not.toHaveProperty("products");

    expect(toolMsgs[1]!.content).toBe(
      '{"totalReturned":2,"products":[{"title":"BEST"}]}',
    );
  });

  it("keeps at most the last 6 completed turns and ignores incomplete trailing turns", () => {
    const stored = [
      ...Array.from({ length: 8 }, (_, idx) => makeTurn(idx)).flat(),
      {
        id: "u-incomplete",
        threadId: "t-1",
        sequence: 99,
        role: "user" as const,
        content: "Pergunta sem resposta",
        toolCalls: null,
        toolName: null,
        toolCallId: null,
        sources: null,
        products: null,
        createdAt: "2026-12-04T20:10:00.000Z",
      },
    ];

    const messages = buildStatefulCuratorMessages({
      message: "Nova pergunta",
      storedMessages: stored,
    });

    const userQuestions = messages
      .filter((m) => m.role === "user")
      .map((m) => m.content);
    expect(userQuestions).toEqual([
      "Pergunta 3",
      "Pergunta 4",
      "Pergunta 5",
      "Pergunta 6",
      "Pergunta 7",
      "Pergunta 8",
      "Nova pergunta",
    ]);
  });

  it("enforces assistant(tool_calls) <-> tool(tool_call_id) invariant by dropping corrupted rounds and orphan tool rows", () => {
    const corruptedTurn: StoredChatMessage[] = [
      {
        id: "u-0",
        threadId: "t-1",
        sequence: 1,
        role: "user",
        content: "Quero o mais barato e o mais caro",
        toolCalls: null,
        toolName: null,
        toolCallId: null,
        sources: null,
        products: null,
        createdAt: "2026-12-04T20:00:00.000Z",
      },
      {
        id: "at-0",
        threadId: "t-1",
        sequence: 2,
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "tc-1", function: { name: "query_catalog", arguments: { sortBy: "price_asc" } } },
          { id: "tc-2", function: { name: "query_catalog", arguments: { sortBy: "price_desc" } } },
        ],
        toolName: null,
        toolCallId: null,
        sources: null,
        products: null,
        createdAt: "2026-12-04T20:00:01.000Z",
      },
      // Missing tc-2 response!
      {
        id: "t-0",
        threadId: "t-1",
        sequence: 3,
        role: "tool",
        content: '{"totalReturned":1}',
        toolCalls: null,
        toolName: "query_catalog",
        toolCallId: "tc-1",
        sources: null,
        products: null,
        createdAt: "2026-12-04T20:00:02.000Z",
      },
      // Stray orphan tool row with missing toolName
      {
        id: "t-orphan",
        threadId: "t-1",
        sequence: 4,
        role: "tool",
        content: '{"orphan":true}',
        toolCalls: null,
        toolName: null,
        toolCallId: "tc-orphan",
        sources: null,
        products: null,
        createdAt: "2026-12-04T20:00:02.000Z",
      },
      {
        id: "a-0",
        threadId: "t-1",
        sequence: 5,
        role: "assistant",
        content: "O mais barato é BEST.",
        toolCalls: null,
        toolName: null,
        toolCallId: null,
        sources: null,
        products: null,
        createdAt: "2026-12-04T20:00:03.000Z",
      },
    ];

    const messages = buildStatefulCuratorMessages({
      message: "E tem CD?",
      storedMessages: corruptedTurn,
    });

    // Corrupted tool round is dropped, preserving valid [system, user, assistant, user]
    expect(messages.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(messages[2]?.content).toBe("O mais barato é BEST.");
  });

  it("enforces maxHistoryChars budget by stripping old tool rounds first, then dropping oldest turns", () => {
    const stored = [
      ...makeTurn(0, { assistantContent: "A".repeat(200) }),
      ...makeTurn(1, { assistantContent: "B".repeat(200) }),
      ...makeTurn(2, { assistantContent: "C".repeat(200) }),
    ];

    const tightMessages = buildStatefulCuratorMessages({
      message: "Pergunta atual",
      storedMessages: stored,
      maxHistoryChars: 550,
    });

    // Always keeps system + current user, drops oldest turns to stay within budget
    expect(tightMessages[0]?.role).toBe("system");
    expect(tightMessages.at(-1)).toEqual({
      role: "user",
      content: "Pergunta atual",
    });
    const keptUsers = tightMessages
      .filter((m) => m.role === "user")
      .map((m) => m.content);
    expect(keptUsers).toContain("Pergunta 3");
    expect(keptUsers).not.toContain("Pergunta 1");
  });
});
