import {
  EDITION_PT,
  FORMAT_PT,
  ORDER_STATUS_PT,
  formatPriceBrl,
} from "./catalog-labels.ts";
import type {
  ChatHistoryMessage,
  ChatRecommendedProduct,
  ChatUserContext,
  LlmMessage,
  RetrievedKnowledgeChunk,
} from "./chat.types.ts";

export interface BuildCuratorMessagesInput {
  message: string;
  history: ChatHistoryMessage[];
  helpChunks: RetrievedKnowledgeChunk[];
  recommendedProducts: ChatRecommendedProduct[];
  userContext: ChatUserContext | null;
  isRecommendationFallback?: boolean;
}

const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_ENTRY_CHARS = 1200;
const MAX_HISTORY_TOTAL_CHARS = 4500;

const orderDateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const formatOrderDate = (isoDate: string): string | null => {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return null;
  return orderDateFormatter.format(date);
};

const truncateHistoryContent = (content: string): string => {
  const trimmed = content.trim();
  if (trimmed.length <= MAX_HISTORY_ENTRY_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_HISTORY_ENTRY_CHARS - 1).trimEnd()}…`;
};

const buildHelpContextBlock = (chunks: RetrievedKnowledgeChunk[]): string => {
  if (chunks.length === 0) {
    return "Nenhum trecho de política/ajuda foi recuperado para esta pergunta.";
  }

  return chunks
    .map(
      (chunk, index) =>
        `[${index + 1}] ${chunk.title} (${chunk.metadata.domain ?? "Base Spinova"})\n${chunk.content}`,
    )
    .join("\n\n");
};

const buildCatalogContextBlock = (
  recommendedProducts: ChatRecommendedProduct[],
  isRecommendationFallback = false,
): string => {
  if (recommendedProducts.length === 0) {
    return "Nenhum disco específico do catálogo foi recuperado para esta pergunta.";
  }

  const lines = recommendedProducts.map((product, index) => {
    const stock = product.inStock ? "Em estoque" : "Esgotado";
    const origin = product.isImported ? "Importado" : "Nacional";
    const genre = product.genre ?? "Sem gênero informado";
    const hasPromo =
      product.compareAtPrice !== null &&
      Number(product.compareAtPrice) > Number(product.price);
    const priceLabel = hasPromo
      ? `${formatPriceBrl(product.price)} (em promoção, de ${formatPriceBrl(product.compareAtPrice!)})`
      : formatPriceBrl(product.price);
    const summary = `${index + 1}. **${product.title}** — ${product.artist.name} | ${FORMAT_PT[product.format]} (${EDITION_PT[product.edition]}, ${origin}) | Gênero: ${genre} | Preço: ${priceLabel} | ${stock}`;
    return product.description
      ? `${summary}\n   Sobre o disco: ${product.description}`
      : summary;
  });

  const heading = isRecommendationFallback
    ? "Alternativas em destaque do catálogo (NÃO houve correspondência exata com o pedido específico; avise o cliente com transparência e ofereça estes títulos disponíveis como alternativas — estes são os ÚNICOS discos que aparecerão nos cards abaixo da sua resposta):"
    : "Discos em destaque (estes são os ÚNICOS discos que aparecerão nos cards abaixo da sua resposta):";

  return `${heading}\n${lines.join("\n")}`;
};

const buildUserContextBlock = (userContext: ChatUserContext): string => {
  const parts: string[] = [];

  if (userContext.recentOrders.length > 0) {
    const orderLines = userContext.recentOrders.slice(0, 5).map((order) => {
      const items = order.items
        .map((item) => `${item.title} (${item.artistName}, ${item.quantity}x)`)
        .join("; ");
      const formattedDate = formatOrderDate(order.createdAt);
      const dateSegment = formattedDate ? ` | Data: ${formattedDate}` : "";
      return `- Pedido #${order.id.slice(0, 8).toUpperCase()}${dateSegment} | Status: ${ORDER_STATUS_PT[order.status]} | Total: ${formatPriceBrl(order.total)} | Itens: ${items}`;
    });
    parts.push(`Pedidos recentes do cliente:\n${orderLines.join("\n")}`);
  } else {
    parts.push("O cliente ainda não possui pedidos registrados na Spinova.");
  }

  if (userContext.purchasedArtists.length > 0) {
    parts.push(
      `Artistas já comprados: ${userContext.purchasedArtists.slice(0, 8).join(", ")}.`,
    );
  }

  if (userContext.preferredGenres.length > 0) {
    parts.push(
      `Gêneros de interesse: ${userContext.preferredGenres.slice(0, 6).join(", ")}.`,
    );
  }

  if (userContext.wishlist.length > 0) {
    const wishlistLines = userContext.wishlist
      .slice(0, 5)
      .map((item) => `${item.title} (${item.artistName})`);
    parts.push(`Lista de desejos: ${wishlistLines.join(", ")}.`);
  }

  if (userContext.cart && userContext.cart.length > 0) {
    const cartLines = userContext.cart
      .slice(0, 8)
      .map(
        (item) =>
          `${item.title} (${item.artistName}, ${item.quantity}x, ${formatPriceBrl(item.price)})`,
      );
    parts.push(`Carrinho atual do cliente: ${cartLines.join("; ")}.`);
  }

  return parts.join("\n");
};

export const buildCuratorMessages = (
  input: BuildCuratorMessagesInput,
): LlmMessage[] => {
  const promptParts = [
    "Você é o **Spinova AI Curator**, assistente oficial e curador de vinis da loja Spinova.",
    "",
    "Diretrizes obrigatórias:",
    "1. Responda sempre em **português brasileiro**, com tom acolhedor, apaixonado por música/vinil e fácil de ler no celular.",
    "2. Use **Markdown limpo** (negrito, itálico, listas com bullet points).",
    "3. **Nunca invente** discos, preços, disponibilidade em estoque, prazos, números de pedido ou políticas. Use apenas os fatos presentes no contexto abaixo.",
    "4. Ao recomendar discos, faça uma lista com bullet points citando **EXCLUSIVAMENTE** os títulos listados em `Discos em destaque` abaixo (nome exato do artista e álbum, nunca da sua memória) com um comentário breve e envolvente sobre a sonoridade e edição. Para perguntas objetivas (ex.: preço, estoque ou edição de um disco específico), responda de forma direta sem enrolação. **NUNCA** escreva links falsos nem rótulos como `[Card 1](#)`, `Card 1` ou `Card 2` — a interface já exibe os cards visuais automaticamente abaixo do seu texto.",
    "5. Se não houver informação suficiente no contexto para responder com certeza, diga isso com transparência e sugira falar com o suporte humano ou consultar o catálogo.",
    "",
    "### Base de Conhecimento Spinova (Políticas e Guia do Vinil)",
    buildHelpContextBlock(input.helpChunks),
    "",
    "### Catálogo Spinova",
    buildCatalogContextBlock(
      input.recommendedProducts,
      input.isRecommendationFallback,
    ),
  ];

  if (input.userContext) {
    promptParts.push(
      "",
      "### Perfil e Histórico do Cliente",
      buildUserContextBlock(input.userContext),
    );
  }

  const systemPrompt = promptParts.join("\n");

  const normalizedHistory: LlmMessage[] = [];
  const rawHistory = input.history
    .filter((entry) => entry.content.trim().length > 0)
    .slice(-MAX_HISTORY_TURNS);

  for (const entry of rawHistory) {
    const content = truncateHistoryContent(entry.content);
    const last = normalizedHistory[normalizedHistory.length - 1];
    if (last?.role === entry.role) {
      normalizedHistory[normalizedHistory.length - 1] = {
        role: entry.role,
        content,
      };
    } else {
      normalizedHistory.push({ role: entry.role, content });
    }
  }

  while (normalizedHistory[0]?.role === "assistant") {
    normalizedHistory.shift();
  }

  if (normalizedHistory[normalizedHistory.length - 1]?.role === "user") {
    normalizedHistory.pop();
  }

  const trimmedHistory: LlmMessage[] = [];
  let historyChars = 0;
  for (let i = normalizedHistory.length - 1; i >= 0; i -= 1) {
    const entry = normalizedHistory[i]!;
    if (
      trimmedHistory.length > 0 &&
      historyChars + entry.content.length > MAX_HISTORY_TOTAL_CHARS
    ) {
      break;
    }
    trimmedHistory.unshift(entry);
    historyChars += entry.content.length;
  }

  while (trimmedHistory[0]?.role === "assistant") {
    trimmedHistory.shift();
  }

  const userContent =
    input.recommendedProducts.length > 0
      ? [
          input.message.trim(),
          "",
          "---",
          "ATENÇÃO (regra estrita): responda diretamente à pergunta do cliente. Para recomendar ou indicar discos do catálogo, utilize SOMENTE os discos listados abaixo, com exatamente estes nomes de álbum e artista (você também pode mencionar discos que apareçam nos Pedidos recentes ou na Lista de desejos do cliente no contexto acima, quando relevante para a pergunta). É PROIBIDO inventar ou mencionar qualquer outro artista ou disco da sua memória:",
          ...input.recommendedProducts.map(
            (p, i) => `${i + 1}. ${p.artist.name} — ${p.title}`,
          ),
        ].join("\n")
      : input.message.trim();

  return [
    { role: "system", content: systemPrompt },
    ...trimmedHistory,
    { role: "user", content: userContent },
  ];
};
