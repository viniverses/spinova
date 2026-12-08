import { describe, expect, it } from "vitest";

import type { StoredChatMessage } from "./chat.types.ts";
import { buildStatefulCuratorMessages } from "./prompt-builder.ts";

const makeTurn = (
  turnIdx: number,
  assistantContent = `Resposta ${turnIdx + 1}`,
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
          function: { name: "query_catalog", arguments: { sortBy: "price_desc" } },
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
      content: '{"totalReturned":5,"products":[{"title":"Pang"}]}',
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
      content: assistantContent,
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
  it("builds [system, user] when thread is empty", () => {
    const messages = buildStatefulCuratorMessages({
      message: "Quais os 5 vinis mais caros?",
      storedMessages: [],
    });

    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[1]).toEqual({
      role: "user",
      content: "Quais os 5 vinis mais caros?",
    });
  });

  it("replays only [user, assistant] from completed turns without stale tool payloads", () => {
    const messages = buildStatefulCuratorMessages({
      message: "E os mais baratos?",
      storedMessages: makeTurn(0, "Os mais caros começam em R$ 279,90."),
    });

    expect(messages.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(messages[2]?.content).toBe("Os mais caros começam em R$ 279,90.");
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
});
