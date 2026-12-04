import { describe, expect, it, vi } from "vitest";

import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import type {
  ChatRecommendedProduct,
  ChatStreamEvent,
  ChatUserContext,
  RetrievedKnowledgeChunk,
} from "../../domain/chat.types.ts";
import { StreamChatMessageUseCase } from "./stream-chat-message.use-case.ts";

const sampleProduct: ChatRecommendedProduct = {
  id: "prod-1",
  title: "Rumours",
  artist: { id: "art-1", name: "Fleetwood Mac", slug: "fleetwood-mac" },
  price: "229.90",
  compareAtPrice: null,
  edition: "standard",
  format: "vinyl",
  inStock: true,
  isImported: true,
  genre: "Classic Rock",
  image: { url: "https://example.com/rumours.jpg", altText: "Rumours" },
};

const ownedProduct: ChatRecommendedProduct = {
  ...sampleProduct,
  id: "prod-owned",
  title: "LP1",
  artist: { id: "art-2", name: "FKA twigs", slug: "fka-twigs" },
};

const sampleHelpChunk: RetrievedKnowledgeChunk = {
  id: "chunk-help-1",
  sourceType: "help_topic",
  sourceId: "delivery",
  title: "Envios e Embalagem — Embalagem Blindada",
  content: "Caixas Mailing Armor para vinil.",
  metadata: {
    domain: "Base Spinova · Envio Especializado",
    helpTopicId: "delivery",
  },
  similarity: 0.85,
};

const sampleUserContext: ChatUserContext = {
  recentOrders: [],
  purchasedProductIds: ["prod-owned"],
  purchasedArtists: ["FKA twigs"],
  preferredGenres: ["Classic Rock"],
  wishlist: [],
};

describe("StreamChatMessageUseCase", () => {
  it("personalizes recommendation embedding with user taste and excludes already-purchased discs", async () => {
    const embedding = {
      embed: vi.fn().mockResolvedValue([[0.1, 0.2, 0.3]]),
    };
    const knowledgeRetriever = {
      searchSimilar: vi.fn().mockResolvedValue([
        {
          id: "chunk-owned",
          sourceType: "product",
          sourceId: "prod-owned",
          title: "LP1 — FKA twigs",
          content: "LP1",
          metadata: { productId: "prod-owned" },
          similarity: 0.9,
        },
      ]),
    };
    const userContext = {
      getUserContext: vi.fn().mockResolvedValue(sampleUserContext),
    };
    const catalog = {
      findByIds: vi.fn().mockResolvedValue([ownedProduct]),
      findByTextMatch: vi.fn().mockResolvedValue([]),
      findRecommendations: vi.fn().mockResolvedValue([sampleProduct]),
    };
    const llmChat = {
      streamChat: vi.fn().mockImplementation(async function* () {
        yield "Olá! ";
        yield "Separei **Rumours** para você.";
      }),
    };

    const useCase = new StreamChatMessageUseCase({
      embedding,
      knowledgeRetriever,
      userContext,
      catalog,
      llmChat,
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Me recomenda um vinil com base no meu histórico",
      history: [],
    })) {
      events.push(event);
    }

    expect(embedding.embed).toHaveBeenCalledWith(
      [
        "search_query: Me recomenda um vinil com base no meu histórico\nPerfil musical: FKA twigs, Classic Rock",
      ],
      undefined,
    );

    const productsEvent = events.find((e) => e.type === "products");
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      sampleProduct,
    ]);
  });

  it("prioritizes exact lexical catalog matches (e.g. LP1 / FKA twigs) and skips FAQ sources", async () => {
    const searchSimilar = vi.fn().mockResolvedValue([]);
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: { searchSimilar },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([ownedProduct]),
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Temos sim o **LP1** da FKA twigs!";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Vocês têm LP1 da FKA twigs?",
      history: [],
    })) {
      events.push(event);
    }

    const productsEvent = events.find((e) => e.type === "products");
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      ownedProduct,
    ]);
    expect(events.some((e) => e.type === "sources")).toBe(false);
  });

  it("skips catalog products on order status queries", async () => {
    const findByTextMatch = vi.fn().mockResolvedValue([sampleProduct]);
    const searchSimilar = vi.fn().mockResolvedValue([]);
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: { searchSimilar },
      userContext: { getUserContext: vi.fn().mockResolvedValue(sampleUserContext) },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch,
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Você ainda não tem pedidos.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Qual o status do meu último pedido?",
      history: [],
    })) {
      events.push(event);
    }

    expect(findByTextMatch).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === "products")).toBe(false);
  });

  it("suppresses catalog products on help-dominant support queries and cleans citation titles", async () => {
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: {
        searchSimilar: vi.fn().mockImplementation(async (_vec, opts) => {
          if (opts.sourceType === "help_topic") {
            return [{ ...sampleHelpChunk, similarity: 0.88 }];
          }
          return [
            {
              id: "chunk-prod-weak",
              sourceType: "product",
              sourceId: "prod-1",
              title: "Rumours",
              content: "Vinil especial",
              metadata: { productId: "prod-1" },
              similarity: 0.6,
            },
          ];
        }),
      },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([sampleProduct]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Você tem 7 dias para devolução.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Qual o prazo de entrega e embalagem?",
      history: [],
    })) {
      events.push(event);
    }

    expect(events.some((e) => e.type === "products")).toBe(false);
    const sourcesEvent = events.find((e) => e.type === "sources");
    expect(sourcesEvent?.type === "sources" && sourcesEvent.sources[0]?.title).toBe(
      "Envios e Embalagem",
    );
  });

  it("bypasses RAG on short and multi-phrase greetings/small talk", async () => {
    const embedMock = vi.fn();
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: embedMock },
      knowledgeRetriever: { searchSimilar: vi.fn() },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn(),
        findByTextMatch: vi.fn(),
        findRecommendations: vi.fn(),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Olá! Como posso ajudar?";
        }),
      },
    });

    for (const greeting of [
      "Oi!",
      "Oi, tudo bem?",
      "oi tudo bem",
      "ola bom dia",
      "Muito obrigado!",
    ]) {
      const events: ChatStreamEvent[] = [];
      for await (const event of useCase.execute({
        userId: "user-1",
        message: greeting,
        history: [],
      })) {
        events.push(event);
      }

      expect(events.map((e) => e.type)).toEqual(["delta", "done"]);
    }

    expect(embedMock).not.toHaveBeenCalled();
  });

  it("loads real wishlist products without vector search or hallucinated fallback", async () => {
    const embedMock = vi.fn();
    const findByIds = vi.fn().mockResolvedValue([sampleProduct]);
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: embedMock },
      knowledgeRetriever: { searchSimilar: vi.fn() },
      userContext: {
        getUserContext: vi.fn().mockResolvedValue({
          ...sampleUserContext,
          wishlist: [
            {
              productId: sampleProduct.id,
              title: sampleProduct.title,
              artistName: sampleProduct.artist.name,
              genre: sampleProduct.genre,
            },
          ],
        }),
      },
      catalog: {
        findByIds,
        findByTextMatch: vi.fn(),
        findRecommendations: vi.fn(),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Na sua lista de desejos está **Rumours**.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "O que tem na minha lista de desejos?",
      history: [],
    })) {
      events.push(event);
    }

    expect(embedMock).not.toHaveBeenCalled();
    expect(findByIds).toHaveBeenCalledWith([sampleProduct.id]);
    const productsEvent = events.find((e) => e.type === "products");
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      sampleProduct,
    ]);
    expect(events.some((e) => e.type === "sources")).toBe(false);
  });

  it("preserves policy help chunks on mixed product + warranty questions without padding random discs", async () => {
    const returnsChunk: RetrievedKnowledgeChunk = {
      ...sampleHelpChunk,
      sourceId: "returns",
      title: "Trocas e Devoluções — Defeitos de Prensagem",
      content: "Garantia de 30 dias para vinil empenado.",
      metadata: { helpTopicId: "returns", domain: "Base Spinova · Garantia" },
      similarity: 0.71,
    };
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: {
        searchSimilar: vi.fn().mockImplementation(async (_vec, opts) => {
          if (opts.sourceType === "help_topic") return [returnsChunk];
          return [
            {
              id: "chunk-lp1",
              sourceType: "product",
              sourceId: ownedProduct.id,
              title: "LP1 — FKA twigs",
              content: "LP1",
              metadata: { productId: ownedProduct.id },
              similarity: 0.8,
            },
          ];
        }),
      },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([sampleProduct]),
        findByTextMatch: vi.fn().mockResolvedValue([ownedProduct, sampleProduct]),
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Sim, você pode trocar em até 30 dias.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Se o LP1 da FKA twigs vier empenado, posso trocar?",
      history: [],
    })) {
      events.push(event);
    }

    const sourcesEvent = events.find((e) => e.type === "sources");
    expect(sourcesEvent?.type === "sources" && sourcesEvent.sources[0]?.helpTopicId).toBe(
      "returns",
    );
    const productsEvent = events.find((e) => e.type === "products");
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      ownedProduct,
    ]);
  });

  it("does not contaminate explicit genre recommendations with user taste profile", async () => {
    const hipHopProduct: ChatRecommendedProduct = {
      ...sampleProduct,
      id: "prod-hiphop",
      title: "Flower Boy",
      artist: { id: "art-tyler", name: "Tyler, The Creator", slug: "tyler-the-creator" },
      genre: "Hip-hop",
    };
    const embedMock = vi.fn().mockResolvedValue([[0.1, 0.2]]);
    const findRecommendations = vi.fn().mockResolvedValue([]);

    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: embedMock },
      knowledgeRetriever: { searchSimilar: vi.fn().mockResolvedValue([]) },
      userContext: { getUserContext: vi.fn().mockResolvedValue(sampleUserContext) },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([hipHopProduct]),
        findRecommendations,
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Recomendo **Flower Boy**!";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Me recomende discos de hip-hop",
      history: [],
    })) {
      events.push(event);
    }

    expect(embedMock).toHaveBeenCalledWith(
      ["search_query: Me recomende discos de hip-hop"],
      undefined,
    );
    expect(findRecommendations).not.toHaveBeenCalled();
    const productsEvent = events.find((e) => e.type === "products");
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      hipHopProduct,
    ]);
  });

  it("throws ChatServiceUnavailableError if the LLM produces an empty response", async () => {
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn() },
      knowledgeRetriever: { searchSimilar: vi.fn() },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn(),
        findByTextMatch: vi.fn(),
        findRecommendations: vi.fn(),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "   ";
        }),
      },
    });

    const consume = async () => {
      for await (const _event of useCase.execute({
        userId: "user-1",
        message: "Oi!",
        history: [],
      })) {
        // drain
      }
    };

    await expect(consume()).rejects.toBeInstanceOf(ChatServiceUnavailableError);
  });

  it("enriches true follow-ups with previous turn but does not contaminate standalone short questions", async () => {
    const embedMock = vi.fn().mockResolvedValue([[0.1, 0.2]]);
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: embedMock },
      knowledgeRetriever: { searchSimilar: vi.fn().mockResolvedValue([]) },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Sim.";
        }),
      },
    });

    const history = [
      { role: "user" as const, content: "Como funcionam as pré-vendas?" },
      { role: "assistant" as const, content: "Sua cópia fica reservada." },
    ];

    for await (const _e of useCase.execute({
      userId: "user-1",
      message: "E se eu comprar junto com pronta entrega?",
      history,
    })) {
      // drain
    }

    expect(embedMock).toHaveBeenNthCalledWith(
      1,
      [
        "search_query: Como funcionam as pré-vendas?\nE se eu comprar junto com pronta entrega?",
      ],
      undefined,
    );

    for await (const _e of useCase.execute({
      userId: "user-1",
      message: "Tem desconto no PIX?",
      history,
    })) {
      // drain
    }

    expect(embedMock).toHaveBeenNthCalledWith(
      2,
      ["search_query: Tem desconto no PIX?"],
      undefined,
    );
  });

  it("stops immediately when AbortSignal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn() },
      knowledgeRetriever: { searchSimilar: vi.fn() },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn(),
        findByTextMatch: vi.fn(),
        findRecommendations: vi.fn(),
      },
      llmChat: {
        streamChat: vi.fn(),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute(
      { userId: "user-1", message: "Oi", history: [] },
      controller.signal,
    )) {
      events.push(event);
    }

    expect(events).toEqual([]);
  });

  it("treats order history queries as order-only without attaching catalog recommendations", async () => {
    const findRecommendations = vi.fn().mockResolvedValue([sampleProduct]);
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn() },
      knowledgeRetriever: { searchSimilar: vi.fn() },
      userContext: { getUserContext: vi.fn().mockResolvedValue(sampleUserContext) },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations,
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Você ainda não possui pedidos recentes.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Qual o meu histórico de pedidos?",
      history: [],
    })) {
      events.push(event);
    }

    expect(findRecommendations).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === "products")).toBe(false);
  });

  it("does not attach random discs on vinyl care tip questions", async () => {
    const findRecommendations = vi.fn().mockResolvedValue([sampleProduct]);
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: {
        searchSimilar: vi.fn().mockImplementation(async (_vec, opts) =>
          opts.sourceType === "help_topic" ? [sampleHelpChunk] : [],
        ),
      },
      userContext: { getUserContext: vi.fn().mockResolvedValue(sampleUserContext) },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations,
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Guarde seus discos sempre na vertical.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Me dá dicas de como cuidar dos meus discos",
      history: [],
    })) {
      events.push(event);
    }

    expect(findRecommendations).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === "products")).toBe(false);
  });

  it("treats store special-order FAQ ('encomenda') as policy instead of user orders", async () => {
    const getUserContext = vi.fn();
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: {
        searchSimilar: vi.fn().mockImplementation(async (_vec, opts) =>
          opts.sourceType === "help_topic" ? [sampleHelpChunk] : [],
        ),
      },
      userContext: { getUserContext },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Sim, verificamos encomendas internacionais.";
        }),
      },
    });

    for await (const _e of useCase.execute({
      userId: "user-1",
      message: "Vocês fazem encomenda de discos importados?",
      history: [],
    })) {
      // drain
    }

    expect(getUserContext).not.toHaveBeenCalled();
  });

  it("loads user taste context for implicit personalized recommendation phrasing ('pra mim')", async () => {
    const getUserContext = vi.fn().mockResolvedValue(sampleUserContext);
    const findRecommendations = vi.fn().mockResolvedValue([sampleProduct]);
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: { searchSimilar: vi.fn().mockResolvedValue([]) },
      userContext: { getUserContext },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations,
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Separei **Rumours** pra você!";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Escolhe um vinil pra mim",
      history: [],
    })) {
      events.push(event);
    }

    expect(getUserContext).toHaveBeenCalledWith("user-1");
    expect(findRecommendations).toHaveBeenCalled();
    expect(events.some((e) => e.type === "products")).toBe(true);
  });

  it("passes follow-up context to lexical search and omits tool-orders activity when user context fails", async () => {
    const findByTextMatch = vi.fn().mockResolvedValue([ownedProduct]);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const useCase = new StreamChatMessageUseCase({
        embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
        knowledgeRetriever: { searchSimilar: vi.fn().mockResolvedValue([]) },
        userContext: {
          getUserContext: vi.fn().mockRejectedValue(new Error("DB down")),
        },
        catalog: {
          findByIds: vi.fn().mockResolvedValue([]),
          findByTextMatch,
          findRecommendations: vi.fn().mockResolvedValue([]),
        },
        llmChat: {
          streamChat: vi.fn().mockImplementation(async function* () {
            yield "O **LP1** custa R$ 229,90.";
          }),
        },
      });

      const followUpEvents: ChatStreamEvent[] = [];
      for await (const event of useCase.execute({
        userId: "user-1",
        message: "Quanto custa?",
        history: [
          { role: "user", content: "Vocês têm LP1 da FKA twigs?" },
          { role: "assistant", content: "Temos sim!" },
        ],
      })) {
        followUpEvents.push(event);
      }

      expect(findByTextMatch).toHaveBeenCalledWith(
        "Vocês têm LP1 da FKA twigs?\nQuanto custa?",
        4,
      );

      const orderEvents: ChatStreamEvent[] = [];
      for await (const event of useCase.execute({
        userId: "user-1",
        message: "Qual o status do meu último pedido?",
        history: [],
      })) {
        orderEvents.push(event);
      }

      expect(
        orderEvents.some(
          (e) => e.type === "activity" && e.activity.id === "step-user-context",
        ),
      ).toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("preserves high-confidence help chunks outside POLICY_QUERY_RE even when a product scores slightly higher", async () => {
    const guideChunk: RetrievedKnowledgeChunk = {
      id: "chunk-guide-1",
      sourceType: "help_topic",
      sourceId: "vinyl-guide",
      title: "Guia do Vinil — FAQ",
      content: "Informações técnicas de masterização ficam na ficha do produto.",
      metadata: {
        domain: "Base Spinova · Guia do Colecionador",
        helpTopicId: "vinyl-guide",
      },
      similarity: 0.72,
    };

    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: {
        searchSimilar: vi.fn().mockImplementation(async (_vec, opts) => {
          if (opts.sourceType === "help_topic") return [guideChunk];
          return [
            {
              id: "chunk-prod-1",
              sourceType: "product",
              sourceId: sampleProduct.id,
              title: "Rumours — Fleetwood Mac",
              content: "Rumours",
              metadata: { productId: sampleProduct.id },
              similarity: 0.78,
            },
          ];
        }),
      },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([sampleProduct]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Você pode conferir isso na ficha do produto.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Como saber se a edição tem corte em meia velocidade?",
      history: [],
    })) {
      events.push(event);
    }

    const sourcesEvent = events.find((e) => e.type === "sources");
    expect(sourcesEvent?.type === "sources" && sourcesEvent.sources[0]?.helpTopicId).toBe(
      "vinyl-guide",
    );
  });

  it("still drops low-confidence help chunks when a product match clearly dominates", async () => {
    const weakHelpChunk: RetrievedKnowledgeChunk = {
      ...sampleHelpChunk,
      similarity: 0.5,
    };

    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: {
        searchSimilar: vi.fn().mockImplementation(async (_vec, opts) => {
          if (opts.sourceType === "help_topic") return [weakHelpChunk];
          return [
            {
              id: "chunk-prod-1",
              sourceType: "product",
              sourceId: sampleProduct.id,
              title: "Rumours — Fleetwood Mac",
              content: "Rumours",
              metadata: { productId: sampleProduct.id },
              similarity: 0.82,
            },
          ];
        }),
      },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([sampleProduct]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Temos **Rumours** disponível.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Tem discos clássicos de rock dos anos 70?",
      history: [],
    })) {
      events.push(event);
    }

    expect(events.some((e) => e.type === "sources")).toBe(false);
    const productsEvent = events.find((e) => e.type === "products");
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      sampleProduct,
    ]);
  });

  it("degrades gracefully when vector knowledge retrieval fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const useCase = new StreamChatMessageUseCase({
        embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
        knowledgeRetriever: {
          searchSimilar: vi
            .fn()
            .mockRejectedValue(new Error("pgvector extension unavailable")),
        },
        userContext: { getUserContext: vi.fn().mockResolvedValue(sampleUserContext) },
        catalog: {
          findByIds: vi.fn().mockResolvedValue([]),
          findByTextMatch: vi.fn().mockResolvedValue([]),
          findRecommendations: vi.fn().mockResolvedValue([sampleProduct]),
        },
        llmChat: {
          streamChat: vi.fn().mockImplementation(async function* () {
            yield "Separei **Rumours** para você!";
          }),
        },
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of useCase.execute({
        userId: "user-1",
        message: "Me recomenda um disco de rock clássico",
        history: [],
      })) {
        events.push(event);
      }

      expect(warnSpy).toHaveBeenCalled();
      expect(events.some((e) => e.type === "sources")).toBe(false);
      const productsEvent = events.find((e) => e.type === "products");
      expect(
        productsEvent?.type === "products" && productsEvent.products,
      ).toEqual([sampleProduct]);
      expect(events.some((e) => e.type === "delta")).toBe(true);
      expect(events.at(-1)).toEqual({ type: "done" });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("degrades gracefully when embedding generation fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const searchSimilar = vi.fn();
    try {
      const useCase = new StreamChatMessageUseCase({
        embedding: {
          embed: vi
            .fn()
            .mockRejectedValue(
              new ChatServiceUnavailableError(
                "O assistente demorou demais para responder. Tente novamente em instantes.",
              ),
            ),
        },
        knowledgeRetriever: { searchSimilar },
        userContext: {
          getUserContext: vi.fn().mockResolvedValue(sampleUserContext),
        },
        catalog: {
          findByIds: vi.fn().mockResolvedValue([]),
          findByTextMatch: vi.fn().mockResolvedValue([]),
          findRecommendations: vi.fn().mockResolvedValue([sampleProduct]),
        },
        llmChat: {
          streamChat: vi.fn().mockImplementation(async function* () {
            yield "Separei **Rumours** para você!";
          }),
        },
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of useCase.execute({
        userId: "user-1",
        message: "Me recomenda um disco de rock clássico",
        history: [],
      })) {
        events.push(event);
      }

      expect(warnSpy).toHaveBeenCalledWith(
        "[chat] Failed to embed query; continuing without vector retrieval",
        expect.any(ChatServiceUnavailableError),
      );
      expect(searchSimilar).not.toHaveBeenCalled();
      expect(events.some((e) => e.type === "sources")).toBe(false);
      const productsEvent = events.find((e) => e.type === "products");
      expect(
        productsEvent?.type === "products" && productsEvent.products,
      ).toEqual([sampleProduct]);
      expect(events.some((e) => e.type === "delta")).toBe(true);
      expect(events.at(-1)).toEqual({ type: "done" });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("stops silently without warning when aborted during embedding", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const controller = new AbortController();
    const streamChat = vi.fn();
    try {
      const useCase = new StreamChatMessageUseCase({
        embedding: {
          embed: vi.fn().mockImplementation(async () => {
            controller.abort();
            throw new DOMException("Aborted", "AbortError");
          }),
        },
        knowledgeRetriever: { searchSimilar: vi.fn() },
        userContext: { getUserContext: vi.fn() },
        catalog: {
          findByIds: vi.fn().mockResolvedValue([]),
          findByTextMatch: vi.fn().mockResolvedValue([]),
          findRecommendations: vi.fn().mockResolvedValue([]),
        },
        llmChat: { streamChat },
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of useCase.execute(
        {
          userId: "user-1",
          message: "Qual o prazo de entrega?",
          history: [],
        },
        controller.signal,
      )) {
        events.push(event);
      }

      expect(warnSpy).not.toHaveBeenCalled();
      expect(streamChat).not.toHaveBeenCalled();
      expect(events.some((e) => e.type === "delta" || e.type === "done")).toBe(
        false,
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("resolves follow-up price/origin questions against the album recommended by the assistant", async () => {
    const flowerBoy: ChatRecommendedProduct = {
      ...sampleProduct,
      id: "prod-flower-boy",
      title: "Flower Boy",
      artist: {
        id: "art-tyler",
        name: "Tyler, The Creator",
        slug: "tyler-the-creator",
      },
      price: "289.90",
      isImported: true,
      genre: "Hip-hop",
    };

    const findByTextMatch = vi.fn().mockResolvedValue([flowerBoy]);
    const findRecommendations = vi.fn().mockResolvedValue([]);
    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: { searchSimilar: vi.fn().mockResolvedValue([]) },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch,
        findRecommendations,
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "O **Flower Boy** custa R$ 289,90 e é importado.";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Quanto custa?",
      history: [
        { role: "user", content: "Me recomenda um vinil" },
        {
          role: "assistant",
          content:
            "Separei uma ótima pedida:\n- **Flower Boy** — Tyler, The Creator: hip-hop melódico em edição especial.",
        },
      ],
    })) {
      events.push(event);
    }

    expect(findByTextMatch).toHaveBeenCalledWith(
      "Flower Boy — Tyler, The Creator\nQuanto custa?",
      4,
    );
    expect(findRecommendations).not.toHaveBeenCalled();
    const productsEvent = events.find((e) => e.type === "products");
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      flowerBoy,
    ]);
  });

  it("uses structured catalog filters for price/promo queries without product vector search", async () => {
    const findByFilters = vi.fn().mockResolvedValue([sampleProduct]);
    const embed = vi.fn();
    const searchSimilar = vi.fn();

    const useCase = new StreamChatMessageUseCase({
      embedding: { embed },
      knowledgeRetriever: { searchSimilar },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findByFilters,
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "O vinil mais barato em estoque é este:";
        }),
      },
    });

    const events: ChatStreamEvent[] = [];
    for await (const event of useCase.execute({
      userId: "user-1",
      message: "Qual o vinil mais barato?",
      history: [],
    })) {
      events.push(event);
    }

    expect(findByFilters).toHaveBeenCalledWith({
      filter: { sortBy: "price_asc" },
      limit: 4,
    });
    expect(embed).not.toHaveBeenCalled();
    expect(searchSimilar).not.toHaveBeenCalled();
    const productsEvent = events.find((e) => e.type === "products");
    expect(productsEvent?.type === "products" && productsEvent.products).toEqual([
      sampleProduct,
    ]);
  });

  it("excludes wishlist and cart items from fallback recommendations and signals fallback in prompt", async () => {
    const findRecommendations = vi.fn().mockResolvedValue([sampleProduct]);
    const streamChat = vi.fn().mockImplementation(async function* () {
      yield "Não temos heavy metal no momento, mas veja estas alternativas:";
    });

    const useCase = new StreamChatMessageUseCase({
      embedding: { embed: vi.fn().mockResolvedValue([[0.1, 0.2]]) },
      knowledgeRetriever: { searchSimilar: vi.fn().mockResolvedValue([]) },
      userContext: {
        getUserContext: vi.fn().mockResolvedValue({
          recentOrders: [],
          purchasedProductIds: ["prod-owned"],
          purchasedArtists: [],
          preferredGenres: [],
          wishlist: [
            {
              productId: "prod-wish",
              title: "Blonde",
              artistName: "Frank Ocean",
              genre: null,
            },
          ],
          cart: [
            {
              productId: "prod-cart",
              title: "SOS",
              artistName: "SZA",
              genre: null,
              quantity: 1,
              price: "219.90",
            },
          ],
        }),
      },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations,
      },
      llmChat: { streamChat },
    });

    for await (const _event of useCase.execute({
      userId: "user-1",
      message: "Me recomenda um vinil de heavy metal",
      history: [],
    })) {
      // consume
    }

    expect(findRecommendations).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeProductIds: ["prod-owned", "prod-wish", "prod-cart"],
      }),
    );
    const llmMessages = streamChat.mock.calls[0]?.[0] as Array<{ content: string }>;
    expect(llmMessages[0]?.content).toContain("Alternativas em destaque do catálogo");
  });

  it("uses LLM intent router standaloneQuery + filter and skips router on small talk fast-path", async () => {
    const route = vi.fn().mockResolvedValue({
      trimmedMessage: "e tem colorido?",
      normalizedMessage: "e tem colorido?",
      isSmallTalk: false,
      wantsOrders: false,
      wantsWishlist: false,
      wantsCart: false,
      wantsPolicy: false,
      isPersonalizedRec: false,
      wantsRecommendations: false,
      needsUserContext: false,
      isOrderOnly: false,
      isWishlistOnly: false,
      isCartOnly: false,
      skipCatalogSearch: false,
      skipHelp: true,
      catalogFilter: { edition: "colored" },
      effectiveQuery: "discos de Pink Floyd em edição colorida",
    });
    const searchHybrid = vi.fn().mockResolvedValue([sampleProduct]);

    const useCase = new StreamChatMessageUseCase({
      intentRouter: { route },
      embedding: { embed: vi.fn().mockResolvedValue([[0.2, 0.3]]) },
      knowledgeRetriever: { searchSimilar: vi.fn().mockResolvedValue([]) },
      userContext: { getUserContext: vi.fn() },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findByFilters: vi.fn().mockResolvedValue([]),
        searchHybrid,
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Temos edição colorida disponível!";
        }),
      },
    });

    // Small-talk fast-path skips router
    for await (const _event of useCase.execute({
      userId: "user-1",
      message: "Oi tudo bem!",
      history: [],
    })) {
      // consume
    }
    expect(route).not.toHaveBeenCalled();

    // Non-small-talk invokes router + hybrid search with standaloneQuery & filter
    for await (const _event of useCase.execute({
      userId: "user-1",
      message: "e tem colorido?",
      history: [{ role: "user", content: "Vocês têm Pink Floyd?" }],
    })) {
      // consume
    }
    expect(route).toHaveBeenCalledTimes(1);
    expect(searchHybrid).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "discos de Pink Floyd em edição colorida",
        filter: { edition: "colored" },
      }),
    );
  });

  it("falls back to regex classifier when intentRouter returns null", async () => {
    const route = vi.fn().mockResolvedValue(null);
    const getCart = vi.fn().mockResolvedValue([]);

    const useCase = new StreamChatMessageUseCase({
      intentRouter: { route },
      embedding: { embed: vi.fn() },
      knowledgeRetriever: { searchSimilar: vi.fn() },
      userContext: {
        getUserContext: vi.fn(),
        getCart,
      },
      catalog: {
        findByIds: vi.fn().mockResolvedValue([]),
        findByTextMatch: vi.fn().mockResolvedValue([]),
        findRecommendations: vi.fn().mockResolvedValue([]),
      },
      llmChat: {
        streamChat: vi.fn().mockImplementation(async function* () {
          yield "Seu carrinho está vazio no momento.";
        }),
      },
    });

    for await (const _event of useCase.execute({
      userId: "user-99",
      message: "O que tem no meu carrinho?",
      history: [],
    })) {
      // consume
    }

    expect(route).toHaveBeenCalledTimes(1);
    expect(getCart).toHaveBeenCalledWith("user-99");
  });
});
