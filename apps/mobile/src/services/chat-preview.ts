import type { AgentActivityItem } from "@/components/beui/components/agent-activity";
import { getAllHelpTopics, type HelpTopicDetail } from "@/data/help-content";
import type {
  ChatRecommendedProduct,
  ChatSource,
  SendChatMessageResult,
} from "./chat";
import { getOrders, type Order } from "./orders";
import { getProducts, type ProductCatalogItem } from "./products";

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

const KEYWORD_BOOSTS: Array<{ topicId: string; words: string[] }> = [
  {
    topicId: "delivery",
    words: [
      "entrega",
      "prazo",
      "frete",
      "sedex",
      "pac",
      "correios",
      "embalagem",
      "rastreio",
      "rastreamento",
      "envio",
      "postagem",
    ],
  },
  {
    topicId: "other",
    words: [
      "pre-venda",
      "prevenda",
      "venda",
      "180g",
      "cuidado",
      "cuidar",
      "armazenar",
      "empenado",
      "picture",
      "colorido",
      "remasterizado",
      "encomenda",
    ],
  },
  {
    topicId: "returns",
    words: [
      "troca",
      "devolucao",
      "defeito",
      "pulando",
      "arrependimento",
      "estorno",
      "amassada",
      "avaria",
      "garantia",
    ],
  },
  {
    topicId: "payments",
    words: [
      "pagamento",
      "pix",
      "cartao",
      "credito",
      "parcela",
      "parcelar",
      "boleto",
      "desconto",
    ],
  },
  {
    topicId: "security",
    words: ["seguranca", "privacidade", "lgpd", "original", "autentico", "ssl"],
  },
];

function searchHelpTopics(query: string): Array<{
  topic: HelpTopicDetail;
  score: number;
  snippets: string[];
}> {
  const normalizedQuery = normalize(query);
  const terms = normalizedQuery
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3);

  const topics = getAllHelpTopics();
  const scored = topics.map((topic) => {
    let score = 0;
    const snippets: string[] = [];

    for (const boost of KEYWORD_BOOSTS) {
      if (
        boost.topicId === topic.id &&
        boost.words.some((w) => normalizedQuery.includes(w))
      ) {
        score += 4;
      }
    }

    for (const section of topic.sections) {
      const hay = normalize(
        `${section.title} ${section.description} ${(section.tips ?? []).join(" ")}`,
      );
      const hits = terms.filter((t) => hay.includes(t)).length;
      if (hits > 0) {
        score += hits * 2;
        snippets.push(`**${section.title}:** ${section.description}`);
      }
    }

    for (const faq of topic.faqs) {
      const hay = normalize(`${faq.question} ${faq.answer}`);
      const hits = terms.filter((t) => hay.includes(t)).length;
      if (hits > 0) {
        score += hits * 2;
        snippets.push(`**${faq.question}**\n${faq.answer}`);
      }
    }

    return { topic, score, snippets };
  });

  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);
}

function isRecommendationIntent(query: string): boolean {
  const q = normalize(query);
  return [
    "sugest",
    "recomend",
    "indic",
    "historico",
    "compras",
    "parecido",
    "similar",
    "descobrir",
    "curadoria",
    "catalogo",
    "vinil",
    "disco",
  ].some((k) => q.includes(k));
}

function isOrderStatusIntent(query: string): boolean {
  const q = normalize(query);
  return [
    "meu pedido",
    "meus pedidos",
    "ultimo pedido",
    "status do pedido",
    "onde esta",
    "compra recente",
  ].some((k) => q.includes(k));
}

const ORDER_STATUS_PT: Record<Order["status"], string> = {
  pending: "Aguardando pagamento",
  paid: "Pagamento confirmado",
  processing: "Em separação na expedição",
  shipped: "Enviado para entrega",
  delivered: "Entregue",
  cancelled: "Cancelado",
  refunded: "Estornado",
};

/**
 * Temporary client-side preview responder used while `POST /chat/messages`
 * (Ollama + RAG) is not yet deployed on the API.
 */
export async function buildLocalPreviewResponse(
  message: string,
): Promise<SendChatMessageResult> {
  const activities: AgentActivityItem[] = [];
  const sources: ChatSource[] = [];
  let recommendedProducts: ChatRecommendedProduct[] = [];

  if (isOrderStatusIntent(message)) {
    activities.push({
      id: "tool-orders",
      type: "tool",
      action: "read",
      target: "orders.findRecentByUser()",
    });

    try {
      const ordersRes = await getOrders(1, 3);
      const latest = ordersRes.data[0];

      if (latest) {
        const itemsSummary = latest.items
          .map(
            (item) =>
              `- **${item.product.title}** — ${item.product.artist.name} (${item.quantity}x)`,
          )
          .join("\n");

        return {
          reply: `Seu pedido mais recente (#${latest.id.slice(0, 8).toUpperCase()}) está com status **${ORDER_STATUS_PT[latest.status]}**.\n\n${itemsSummary}\n\nTotal: **R$ ${latest.total.replace(".", ",")}**. Se quiser acompanhar ou ver detalhes do endereço, abra a aba *Pedidos* no seu perfil.`,
          activities,
          sources: [
            {
              id: "src-delivery",
              title: "Envios e Rastreamento",
              domain: "Base Spinova · Envios",
              helpTopicId: "delivery",
            },
          ],
          recommendedProducts: [],
          sourceMode: "local-preview",
        };
      }

      return {
        reply:
          "Ainda não encontrei pedidos concluídos na sua conta. Assim que você finalizar uma compra, consigo acompanhar o status por aqui e sugerir novos discos alinhados à sua coleção.",
        activities,
        sources: [],
        recommendedProducts: [],
        sourceMode: "local-preview",
      };
    } catch {
      return {
        reply:
          "Não consegui consultar seus pedidos agora. Verifique se a API está online e tente novamente em instantes.",
        activities,
        sources: [],
        recommendedProducts: [],
        sourceMode: "local-preview",
      };
    }
  }

  const ragMatches = searchHelpTopics(message);
  const normalized = normalize(message);
  const wantsRecommendations =
    (isRecommendationIntent(message) && ragMatches.length === 0) ||
    normalized.includes("historico") ||
    normalized.includes("recomend") ||
    normalized.includes("sugest");

  if (wantsRecommendations) {
    activities.push({
      id: "tool-history",
      type: "tool",
      action: "read",
      target: "orders.getPurchaseHistory()",
    });
    activities.push({
      id: "tool-catalog",
      type: "search",
      query: "catálogo Spinova em estoque",
    });

    let purchasedArtists: string[] = [];
    const purchasedProductIds = new Set<string>();

    try {
      const ordersRes = await getOrders(1, 10);
      for (const order of ordersRes.data) {
        for (const item of order.items) {
          purchasedProductIds.add(item.productId);
          if (item.product.artist?.name) {
            purchasedArtists.push(item.product.artist.name);
          }
        }
      }
      purchasedArtists = [...new Set(purchasedArtists)];
    } catch {
      // Ignore if offline; proceed with curated catalog recommendations
    }

    try {
      const catalogRes = await getProducts({
        collection: "recommendations",
        inStock: true,
        pageSize: 8,
      });

      const filtered = catalogRes.data
        .filter((p: ProductCatalogItem) => !purchasedProductIds.has(p.id))
        .slice(0, 4);

      recommendedProducts =
        filtered.length > 0 ? filtered : catalogRes.data.slice(0, 4);
    } catch {
      recommendedProducts = [];
    }

    const historyLine =
      purchasedArtists.length > 0
        ? `Analisei seu histórico de compras (com discos de **${purchasedArtists.slice(0, 3).join(", ")}**) e separei títulos em estoque que conversam com a sua coleção:`
        : "Como você ainda está montando seu histórico por aqui, separei alguns destaques da **curadoria Spinova** disponíveis em estoque para começar:";

    const listText =
      recommendedProducts.length > 0
        ? `${historyLine}\n\n*Toque em qualquer disco abaixo para ver detalhes da prensagem, faixas e adicionar ao carrinho.*`
        : `${historyLine}\n\nNo momento não consegui carregar o catálogo da API. Assim que o servidor estiver rodando, listo os discos com preço e estoque em tempo real.`;

    return {
      reply: listText,
      activities,
      sources,
      recommendedProducts,
      sourceMode: "local-preview",
    };
  }

  if (ragMatches.length > 0) {
    const primary = ragMatches[0]!;
    activities.push({
      id: "rag-search",
      type: "search",
      query: message,
      results: ragMatches.map((m) => ({
        id: m.topic.id,
        title: m.topic.title,
        domain: `Base Spinova · ${m.topic.badge}`,
      })),
    });

    for (const match of ragMatches) {
      sources.push({
        id: `rag-${match.topic.id}`,
        title: match.topic.title,
        domain: `Base Spinova · ${match.topic.badge}`,
        helpTopicId: match.topic.id,
      });
    }

    const bestSnippets = primary.snippets.slice(0, 2);
    const body =
      bestSnippets.length > 0
        ? bestSnippets.join("\n\n")
        : primary.topic.sections
            .slice(0, 2)
            .map((s) => `**${s.title}:** ${s.description}`)
            .join("\n\n");

    return {
      reply: `${body}\n\n*Se quiser aprofundar, abra a referência completa abaixo ou me pergunte mais detalhes.*`,
      activities,
      sources,
      recommendedProducts: [],
      sourceMode: "local-preview",
    };
  }

  activities.push({
    id: "rag-fallback",
    type: "search",
    query: message,
  });

  return {
    reply:
      "Posso ajudar com dúvidas sobre **prazo de entrega**, embalagem *Mailing Armor*, **pré-vendas**, trocas, pagamento e cuidados com vinil 180g — além de recomendar discos com base no seu histórico de compras.\n\nMe diga o que você procura ou experimente pedir uma recomendação para a sua coleção.",
    activities,
    sources: [
      {
        id: "rag-other",
        title: "Guia do Vinil & Outras Dúvidas",
        domain: "Base Spinova · Guia do Colecionador",
        helpTopicId: "other",
      },
    ],
    recommendedProducts: [],
    sourceMode: "local-preview",
  };
}
