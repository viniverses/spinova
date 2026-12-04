import { describe, expect, it } from "vitest";

import { classifyChatIntent } from "./chat-intent.ts";

describe("classifyChatIntent", () => {
  it("detects short and multi-phrase small talk with or without punctuation", () => {
    expect(classifyChatIntent("Oi!", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("Olá, tudo bem?", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("oi tudo bem", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("ola bom dia", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("E ai tudo certo?", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("Oi bom dia tudo bem", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("valeu muito obrigado", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("Muito obrigado!", []).isSmallTalk).toBe(true);
    expect(classifyChatIntent("Oi, qual o prazo de entrega?", []).isSmallTalk).toBe(
      false,
    );
    expect(classifyChatIntent("oi quero um vinil", []).isSmallTalk).toBe(false);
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

  it("enriches short follow-ups with previous user turn when assistant mentioned no entities", () => {
    const intent = classifyChatIntent("Quanto custa?", [
      { role: "user", content: "Vocês têm LP1 da FKA twigs?" },
      { role: "assistant", content: "Temos sim!" },
    ]);
    expect(intent.effectiveQuery).toBe(
      "Vocês têm LP1 da FKA twigs?\nQuanto custa?",
    );
  });

  it("resolves follow-ups using titles mentioned by the assistant instead of repeating generic recommendation prompts", () => {
    const history = [
      { role: "user" as const, content: "Me recomenda um vinil" },
      {
        role: "assistant" as const,
        content:
          "Separei para você:\n- **Flower Boy** — Tyler, The Creator: edição colorida com produção impecável.",
      },
    ];

    const priceIntent = classifyChatIntent("Quanto custa?", history);
    expect(priceIntent.wantsRecommendations).toBe(false);
    expect(priceIntent.effectiveQuery).toBe(
      "Flower Boy — Tyler, The Creator\nQuanto custa?",
    );

    const originIntent = classifyChatIntent("Esse é importado?", history);
    expect(originIntent.wantsRecommendations).toBe(false);
    expect(originIntent.effectiveQuery).toBe(
      "Flower Boy — Tyler, The Creator\nEsse é importado?",
    );
  });

  it("keeps previous user topic when follow-up asks for other/more recommendations", () => {
    const intent = classifyChatIntent("Tem outro?", [
      { role: "user", content: "Me recomenda um vinil de hip-hop" },
      {
        role: "assistant",
        content: "- **Flower Boy** — Tyler, The Creator: clássico moderno.",
      },
    ]);
    expect(intent.effectiveQuery).toBe(
      "Me recomenda um vinil de hip-hop\nTem outro?",
    );
  });

  it("extracts structured catalog filters for price, promo, edition, origin, and releases", () => {
    expect(classifyChatIntent("Qual o vinil mais barato?", []).catalogFilter).toEqual({
      sortBy: "price_asc",
    });
    expect(
      classifyChatIntent("Quais discos estão em promoção até R$ 200?", []).catalogFilter,
    ).toEqual({
      onSale: true,
      maxPrice: 200,
    });
    expect(classifyChatIntent("Tem vinis coloridos em estoque?", []).catalogFilter).toEqual({
      edition: "colored",
      inStockOnly: true,
    });
    expect(classifyChatIntent("Quais os últimos lançamentos?", []).catalogFilter).toEqual({
      sortBy: "release_desc",
    });
    expect(classifyChatIntent("Discos nacionais", []).catalogFilter).toEqual({
      isImported: false,
    });
    // Does not trigger structured promo/origin filters on payment or special-order policy questions
    expect(classifyChatIntent("PIX tem 5% de desconto?", []).catalogFilter).toBeNull();
    expect(
      classifyChatIntent("Vocês fazem encomenda de discos importados?", []).catalogFilter,
    ).toBeNull();
  });

  it("classifies cart queries as cart-only needing user context", () => {
    const intent = classifyChatIntent("O que tem no meu carrinho?", []);
    expect(intent.wantsCart).toBe(true);
    expect(intent.isCartOnly).toBe(true);
    expect(intent.needsUserContext).toBe(true);
    expect(intent.skipCatalogSearch).toBe(true);
  });

  it("separates tracking/encomenda policy from personal order tracking", () => {
    const howToTrack = classifyChatIntent("Como rastrear um envio?", []);
    expect(howToTrack.wantsPolicy).toBe(true);
    expect(howToTrack.wantsOrders).toBe(false);

    const myTracking = classifyChatIntent("Onde está meu rastreio?", []);
    expect(myTracking.wantsOrders).toBe(true);
    expect(myTracking.wantsPolicy).toBe(false);

    const myParcel = classifyChatIntent("Onde está minha encomenda?", []);
    expect(myParcel.wantsOrders).toBe(true);
    expect(myParcel.wantsPolicy).toBe(false);
  });

  it("allows promo filter alongside PIX mention and handles 'quanto fica?' / 'e o frete?' follow-ups", () => {
    const promoWithPix = classifyChatIntent(
      "Quais discos estão em promoção aceitando PIX?",
      [],
    );
    expect(promoWithPix.catalogFilter).toEqual({ onSale: true });
    expect(promoWithPix.wantsPolicy).toBe(true);

    const followUp = classifyChatIntent("Quanto fica?", [
      { role: "user", content: "Vocês têm Blonde do Frank Ocean?" },
      { role: "assistant", content: "- **Blonde** — Frank Ocean: em estoque." },
    ]);
    expect(followUp.effectiveQuery).toBe("Blonde — Frank Ocean\nQuanto fica?");
  });
});
