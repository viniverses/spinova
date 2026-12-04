import { describe, expect, it } from "vitest";

import { buildCuratorMessages } from "./prompt-builder.ts";

describe("buildCuratorMessages", () => {
  it("builds system prompt with grounded help chunks, live products, user context, and trimmed history", () => {
    const messages = buildCuratorMessages({
      message: "Como funciona a troca de um disco?",
      history: Array.from({ length: 12 }, (_, idx) => ({
        role: idx % 2 === 0 ? ("user" as const) : ("assistant" as const),
        content: `Mensagem ${idx + 1}`,
      })),
      helpChunks: [
        {
          id: "chunk-1",
          sourceType: "help_topic",
          sourceId: "returns",
          title: "Trocas e Devoluções — Direito de Arrependimento",
          content: "Você pode solicitar devolução em até 7 dias corridos.",
          metadata: {
            domain: "Base Spinova · Garantia Spinova",
            helpTopicId: "returns",
          },
          similarity: 0.89,
        },
      ],
      recommendedProducts: [
        {
          id: "prod-1",
          title: "Kind of Blue",
          artist: { id: "art-1", name: "Miles Davis", slug: "miles-davis" },
          price: "249.90",
          compareAtPrice: null,
          edition: "deluxe",
          format: "vinyl",
          inStock: true,
          isImported: true,
          genre: "Jazz",
          image: null,
        },
      ],
      userContext: {
        recentOrders: [
          {
            id: "12345678-aaaa-bbbb-cccc-1234567890ab",
            status: "shipped",
            total: "199.90",
            createdAt: "2026-11-20T12:00:00.000Z",
            items: [
              {
                productId: "prod-0",
                title: "A Love Supreme",
                artistName: "John Coltrane",
                genre: "Jazz",
                quantity: 1,
              },
            ],
          },
        ],
        purchasedProductIds: ["prod-0"],
        purchasedArtists: ["John Coltrane"],
        preferredGenres: ["Jazz"],
        wishlist: [],
      },
    });

    // 1 system + last 6 history + 1 current user message = 8
    expect(messages).toHaveLength(8);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("Spinova AI Curator");
    expect(messages[0]?.content).toContain("7 dias corridos");
    expect(messages[0]?.content).toContain("**Kind of Blue** — Miles Davis");
    expect(messages[0]?.content).toContain("R$ 249,90");
    expect(messages[0]?.content).toContain("#12345678");
    expect(messages[0]?.content).toContain("Enviado para entrega");
    expect(messages[1]?.content).toBe("Mensagem 7");
    expect(messages[messages.length - 1]?.role).toBe("user");
    expect(messages[messages.length - 1]?.content).toContain(
      "Como funciona a troca de um disco?",
    );
    expect(messages[messages.length - 1]?.content).toContain(
      "1. Miles Davis — Kind of Blue",
    );
  });

  it("omits user profile section when userContext was not fetched", () => {
    const messages = buildCuratorMessages({
      message: "Como funciona o PIX?",
      history: [],
      helpChunks: [],
      recommendedProducts: [],
      userContext: null,
    });

    expect(messages[0]?.content).not.toContain("Perfil e Histórico do Cliente");
    expect(messages[0]?.content).not.toContain("não possui pedidos");
  });

  it("drops leading assistant turns and enforces a character budget on history", () => {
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
      ],
      helpChunks: [],
      recommendedProducts: [],
      userContext: null,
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

  it("allows citing user's own orders and wishlist even when catalog recommendations are present", () => {
    const messages = buildCuratorMessages({
      message: "O que já comprei e o que você me recomenda?",
      history: [],
      helpChunks: [],
      recommendedProducts: [
        {
          id: "prod-1",
          title: "Kind of Blue",
          artist: { id: "art-1", name: "Miles Davis", slug: "miles-davis" },
          price: "249.90",
          compareAtPrice: null,
          edition: "deluxe",
          format: "vinyl",
          inStock: true,
          isImported: true,
          genre: "Jazz",
          image: null,
        },
      ],
      userContext: null,
    });

    expect(messages[messages.length - 1]?.content).toContain("Pedidos recentes");
    expect(messages[messages.length - 1]?.content).toContain("Lista de desejos");
  });

  it("includes formatted order dates, cart items, and fallback transparency banner", () => {
    const messages = buildCuratorMessages({
      message: "Me recomenda um vinil de heavy metal",
      history: [],
      helpChunks: [],
      recommendedProducts: [
        {
          id: "prod-1",
          title: "Kind of Blue",
          artist: { id: "art-1", name: "Miles Davis", slug: "miles-davis" },
          price: "249.90",
          compareAtPrice: null,
          edition: "deluxe",
          format: "vinyl",
          inStock: true,
          isImported: true,
          genre: "Jazz",
          image: null,
        },
      ],
      userContext: {
        recentOrders: [
          {
            id: "12345678-abcd-efgh-ijkl-123456789012",
            status: "shipped",
            total: "299.90",
            createdAt: "2026-11-20T15:30:00.000Z",
            items: [
              {
                productId: "prod-old",
                title: "Blonde",
                artistName: "Frank Ocean",
                genre: "R&B",
                quantity: 1,
              },
            ],
          },
        ],
        purchasedProductIds: ["prod-old"],
        purchasedArtists: ["Frank Ocean"],
        preferredGenres: ["R&B"],
        wishlist: [],
        cart: [
          {
            productId: "prod-cart",
            title: "SOS",
            artistName: "SZA",
            genre: "R&B",
            quantity: 2,
            price: "219.90",
          },
        ],
      },
      isRecommendationFallback: true,
    });

    const systemPrompt = messages[0]?.content ?? "";
    expect(systemPrompt).toContain("Alternativas em destaque do catálogo");
    expect(systemPrompt).toContain("Data: 20/11/2026");
    expect(systemPrompt).toContain("Carrinho atual do cliente: SOS (SZA, 2x, R$ 219,90).");
  });
});
