import { describe, expect, it } from "vitest";

import { buildCuratorMessages } from "./prompt-builder.ts";

describe("buildCuratorMessages", () => {
  it("builds system prompt with tool-calling guidelines and trimmed history", () => {
    const messages = buildCuratorMessages({
      message: "Qual o vinil mais barato da loja?",
      history: Array.from({ length: 12 }, (_, idx) => ({
        role: idx % 2 === 0 ? ("user" as const) : ("assistant" as const),
        content: `Mensagem ${idx + 1}`,
      })),
    });

    // 1 system + last 6 history + 1 current user message = 8
    expect(messages).toHaveLength(8);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("Spinova AI Curator");
    expect(messages[0]?.content).toContain("Escopo estrito");
    expect(messages[0]?.content).toContain("query_catalog");
    expect(messages[0]?.content).toContain("search_store_help");
    expect(messages[0]?.content).toContain("priceSummary.tiedCount > 1");
    expect(messages[1]?.content).toBe("Mensagem 7");
    expect(messages[messages.length - 1]).toEqual({
      role: "user",
      content: "Qual o vinil mais barato da loja?",
    });
  });

  it("drops leading assistant turns, trailing user turns, and enforces character budget on history", () => {
    const longText = "a".repeat(3000);
    const messages = buildCuratorMessages({
      message: "Qual o frete?",
      history: [
        { role: "assistant", content: "Sobra de turno anterior" },
        { role: "user", content: longText },
        { role: "assistant", content: longText },
        { role: "user", content: longText },
        { role: "assistant", content: longText },
        { role: "user", content: "Pergunta recente" },
        { role: "assistant", content: "Resposta recente" },
        { role: "user", content: "Pergunta sem resposta" },
      ],
    });

    const historyMessages = messages.slice(1, -1);
    expect(historyMessages[0]?.role).toBe("user");
    expect(historyMessages[historyMessages.length - 1]?.role).toBe("assistant");
    expect(historyMessages.every((m) => m.content.length <= 1200)).toBe(true);
    const totalHistoryChars = historyMessages.reduce(
      (sum, m) => sum + m.content.length,
      0,
    );
    expect(totalHistoryChars).toBeLessThanOrEqual(4500);
  });
});
