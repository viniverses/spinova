import { describe, expect, it } from "vitest";

import { classifyChatIntent } from "./chat-intent.ts";

describe("classifyChatIntent", () => {
  it("detects short and multi-phrase small talk", () => {
    expect(classifyChatIntent("Oi!", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("Olá, tudo bem?", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("Muito obrigado!", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("Oi, qual o prazo de entrega?", []).isSmallTalk).toBe(
      false,
    );
  });

  it("classifies order history as order-only without triggering recommendations", () => {
    const intent = classifyChatIntent("Qual o meu histórico de pedidos?", []);
    expect(intent.wantsOrders).toBe(true);
    expect(intent.wantsRecommendations).toBe(false);
    expect(intent.isOrderOnly).toBe(true);
    expect(intent.skipCatalogSearch).toBe(true);
  });

  it("classifies care tips as policy rather than product recommendations", () => {
    const intent = classifyChatIntent(
      "Me dá dicas de como cuidar dos meus discos",
      [],
    );
    expect(intent.wantsPolicy).toBe(true);
    expect(intent.wantsRecommendations).toBe(false);
    expect(intent.skipHelp).toBe(false);
  });

  it("classifies implicit personalized prompts as recommendations needing user context", () => {
    const intent = classifyChatIntent("Escolhe um vinil pra mim", []);
    expect(intent.isPersonalizedRec).toBe(true);
    expect(intent.wantsRecommendations).toBe(true);
    expect(intent.needsUserContext).toBe(true);
  });

  it("treats store special-order FAQ ('encomenda') as policy, not user orders", () => {
    const intent = classifyChatIntent(
      "Vocês fazem encomenda de discos importados?",
      [],
    );
    expect(intent.wantsOrders).toBe(false);
    expect(intent.wantsPolicy).toBe(true);
  });

  it("enriches short follow-ups with previous user turn", () => {
    const intent = classifyChatIntent("Quanto custa?", [
      { role: "user", content: "Vocês têm LP1 da FKA twigs?" },
      { role: "assistant", content: "Temos sim!" },
    ]);
    expect(intent.effectiveQuery).toBe(
      "Vocês têm LP1 da FKA twigs?\nQuanto custa?",
    );
  });
});
