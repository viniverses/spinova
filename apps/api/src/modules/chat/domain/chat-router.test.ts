import { describe, expect, it } from "vitest";

import {
  buildRouterMessages,
  mapRouterDecisionToIntent,
  parseRouterDecision,
} from "./chat-router.ts";

describe("chat-router", () => {
  it("builds router prompt with at most 4 recent history messages", () => {
    const messages = buildRouterMessages("e tem colorido?", [
      { role: "user", content: "msg 1" },
      { role: "assistant", content: "resp 1" },
      { role: "user", content: "msg 2" },
      { role: "assistant", content: "resp 2" },
      { role: "user", content: "Vocês têm Pink Floyd?" },
      { role: "assistant", content: "Temos The Dark Side of the Moon!" },
    ]);

    expect(messages).toHaveLength(6); // 1 system + 4 history + 1 current user
    expect(messages[1]?.content).toBe("msg 2");
    expect(messages[5]?.content).toBe("e tem colorido?");
  });

  it("parses valid structured router decisions and maps standaloneQuery + filter to ChatIntent", () => {
    const decision = parseRouterDecision({
      intents: ["catalog_search"],
      standaloneQuery: "discos de Pink Floyd em edição colorida",
      filter: { edition: "colored", inStockOnly: true },
    });

    expect(decision).not.toBeNull();
    const intent = mapRouterDecisionToIntent(decision!, "e tem colorido?");
    expect(intent.effectiveQuery).toBe("discos de Pink Floyd em edição colorida");
    expect(intent.catalogFilter).toEqual({
      edition: "colored",
      inStockOnly: true,
    });
    expect(intent.skipCatalogSearch).toBe(false);
    expect(intent.skipHelp).toBe(true);
    expect(intent.needsUserContext).toBe(false);
  });

  it("supports combining multiple intents in the same message (orders + policy)", () => {
    const decision = parseRouterDecision({
      intents: ["orders", "policy"],
      standaloneQuery: "status do meu pedido e política de troca",
      filter: null,
    });

    const intent = mapRouterDecisionToIntent(
      decision!,
      "Onde está meu pedido e como troco se vier amassado?",
    );
    expect(intent.wantsOrders).toBe(true);
    expect(intent.wantsPolicy).toBe(true);
    expect(intent.isOrderOnly).toBe(false);
    expect(intent.skipHelp).toBe(false);
    expect(intent.skipCatalogSearch).toBe(true);
    expect(intent.needsUserContext).toBe(true);
  });

  it("rejects malformed or empty router payloads", () => {
    expect(parseRouterDecision(null)).toBeNull();
    expect(parseRouterDecision({ intents: [], standaloneQuery: "x", filter: null })).toBeNull();
    expect(parseRouterDecision({ intents: ["unknown"], standaloneQuery: "x", filter: null })).toBeNull();
  });
});
