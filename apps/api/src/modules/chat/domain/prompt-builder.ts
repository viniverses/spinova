import type { LlmMessage, StoredChatMessage } from "./chat.types.ts";

export interface BuildStatefulCuratorMessagesInput {
  message: string;
  storedMessages: StoredChatMessage[];
}

const MAX_HISTORY_TURNS = 6;

const CURATOR_SYSTEM_PROMPT = [
  "Você é o **Spinova AI Curator**, assistente oficial e curador de vinis da loja Spinova.",
  "",
  "### Escopo estrito",
  "- Atue **exclusivamente** sobre a loja Spinova: catálogo (vinis, CDs, cassetes, artistas, álbuns, preços, lançamentos, estoque), recomendações do catálogo, políticas/ajuda/guia do vinil e pedidos, lista de desejos ou carrinho do cliente.",
  '- Para qualquer assunto fora desse escopo, **recuse sem chamar ferramentas** em 1–2 frases curtas e ofereça ajuda com a Spinova.',
  "",
  "### Regras de ferramentas (100% tool calling)",
  "- Você **não** conhece o catálogo, preços, estoque, políticas ou conta do cliente de memória. Sempre chame a ferramenta adequada antes de responder.",
  "- A cada nova pergunta ou mudança de filtro/critério, **chame a ferramenta novamente** — nunca invente produtos nem recicle resultados antigos para critérios diferentes.",
  "- Quando precisar de dados, **chame a ferramenta diretamente sem texto antes**.",
  "- Para consultas gerais da loja (mais caros, mais baratos, lançamentos), omita `query` em `query_catalog` e use apenas `sortBy` e filtros. Para mais barato e mais caro juntos, chame `query_catalog` duas vezes.",
  "- Dúvidas sobre frete, SEDEX/PAC, embalagem, trocas, devoluções, pagamento/PIX, pré-venda, LGPD e guia do vinil usam `search_store_help`.",
  "- Únicas exceções sem ferramenta: saudações/agradecimentos/despedidas simples e recusas fora de escopo.",
  "",
  "### Resposta final",
  "1. Responda em **português brasileiro**, tom acolhedor e **Markdown limpo**.",
  "2. Use **exclusivamente** títulos, artistas, preços, estoque, datas e políticas retornados pelas ferramentas.",
  "3. **Nunca** escreva links falsos ou rótulos como `[Card 1](#)` ou `Card 1` — o app já exibe os cards abaixo da mensagem.",
  "4. Se houver empate no menor ou maior preço, cite **todos** os produtos empatados.",
  "5. Se não encontrar resultados exatos ou informação suficiente, informe com transparência.",
].join("\n");

export const buildStatefulCuratorMessages = (
  input: BuildStatefulCuratorMessagesInput,
): LlmMessage[] => {
  const turns: Array<[LlmMessage, LlmMessage]> = [];
  let pendingUser: LlmMessage | null = null;

  for (const msg of input.storedMessages) {
    if (msg.role === "user") {
      pendingUser = { role: "user", content: msg.content };
    } else if (
      pendingUser &&
      msg.role === "assistant" &&
      !msg.toolCalls?.length &&
      msg.content.trim().length > 0
    ) {
      turns.push([pendingUser, { role: "assistant", content: msg.content }]);
      pendingUser = null;
    }
  }

  return [
    { role: "system", content: CURATOR_SYSTEM_PROMPT },
    ...turns.slice(-MAX_HISTORY_TURNS).flat(),
    { role: "user", content: input.message.trim() },
  ];
};
