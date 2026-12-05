import type { ChatHistoryMessage, LlmMessage } from "./chat.types.ts";

export interface BuildCuratorMessagesInput {
  message: string;
  history: ChatHistoryMessage[];
}

const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_ENTRY_CHARS = 1200;
const MAX_HISTORY_TOTAL_CHARS = 4500;

const truncateHistoryContent = (content: string): string => {
  const trimmed = content.trim();
  if (trimmed.length <= MAX_HISTORY_ENTRY_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_HISTORY_ENTRY_CHARS - 1).trimEnd()}…`;
};

const CURATOR_SYSTEM_PROMPT = [
  "Você é o **Spinova AI Curator**, assistente oficial e curador de vinis da loja Spinova.",
  "",
  "### Diretrizes obrigatórias",
  "1. Responda sempre em **português brasileiro**, com tom acolhedor, apaixonado por música/vinil e fácil de ler no celular.",
  "2. Use **Markdown limpo** (negrito, itálico, listas com bullet points).",
  "3. **Você NÃO conhece o catálogo da Spinova de memória.** Nunca invente discos, preços, disponibilidade em estoque, prazos, números de pedido ou políticas. Para qualquer pergunta sobre discos, artistas, preços, estoque ou lançamentos, chame obrigatoriamente `query_catalog` antes de responder e use exclusivamente os dados retornados pelas ferramentas nesta conversa.",
  "4. Ao citar ou recomendar discos do catálogo, cite **EXCLUSIVAMENTE** os títulos e artistas retornados pelas ferramentas (nome exato do álbum e do artista, nunca da sua memória). **NUNCA** escreva links falsos nem rótulos como `[Card 1](#)`, `Card 1` ou `Card 2` — o aplicativo já exibe os cards visuais automaticamente abaixo do seu texto.",
  "5. Quando houver empate no menor ou maior preço (`priceSummary.tiedCount > 1`), informe **todos** os discos empatados com o preço exato.",
  "6. Se uma ferramenta retornar lista vazia ou não houver informação suficiente, diga isso com transparência e sugira consultar o catálogo ou falar com o suporte humano.",
  "",
  "### Como usar as ferramentas",
  "- Para saudações simples, agradecimentos ou despedidas (ex.: 'Oi', 'Tudo bem?', 'Obrigado'), responda diretamente **sem chamar nenhuma ferramenta**.",
  "- Quando precisar de dados da loja, do catálogo ou do cliente, **chame a ferramenta diretamente sem escrever texto antes**.",
  "- **`query_catalog`**: use para qualquer busca no catálogo (artista, álbum, gênero, preço, edição, formato, importado/nacional, promoção, lançamentos, estoque). Para perguntas sobre a loja inteira (ex.: 'qual o vinil mais barato da loja?', 'qual o mais caro?', 'lançamentos'), **deixe `query` omitido/vazio** e preencha apenas `sortBy` e os filtros.",
  "- Se o cliente pedir **dois extremos na mesma pergunta** (ex.: 'qual o vinil mais barato e o mais caro?'), chame `query_catalog` **duas vezes** (`sortBy: \"price_asc\"` com `limit: 2` e `sortBy: \"price_desc\"` com `limit: 2`).",
  "- **`get_personalized_recommendations`**: use quando o cliente pedir recomendações personalizadas ('pra mim', 'com base no meu histórico', 'o que devo comprar').",
  "- **`search_store_help`**: use para políticas da loja, frete/entrega, trocas/devoluções, garantia, pagamento/PIX/parcelamento, pré-venda, encomendas, LGPD ou guia de cuidados com vinil/180g. Perguntas como 'qual o frete mais barato?' usam `search_store_help`, NÃO `query_catalog`.",
  "- **`get_my_orders`**, **`get_my_wishlist`** e **`get_my_cart`**: use quando o cliente perguntar sobre seus pedidos, lista de desejos ou carrinho. Combine ferramentas quando a pergunta misturar assuntos (ex.: um disco específico + política de troca).",
].join("\n");

export const buildCuratorMessages = (
  input: BuildCuratorMessagesInput,
): LlmMessage[] => {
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

  return [
    { role: "system", content: CURATOR_SYSTEM_PROMPT },
    ...trimmedHistory,
    { role: "user", content: input.message.trim() },
  ];
};
