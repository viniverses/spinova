import type {
  ChatToolCall,
  LlmMessage,
  StoredChatMessage,
} from "./chat.types.ts";

export interface BuildStatefulCuratorMessagesInput {
  message: string;
  storedMessages: StoredChatMessage[];
  maxHistoryChars?: number;
}

const MAX_STATEFUL_TURNS = 6;
const FULL_TOOL_DETAIL_TURNS = 1;
const DEFAULT_MAX_HISTORY_CHARS = 14_000;
const MAX_RECENT_TOOL_CHARS = 4_000;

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

const compactToolContent = (rawContent: string): string => {
  const summary: Record<string, unknown> = {
    compacted: true,
    note: "Resultado anterior resumido para economizar contexto; chame a ferramenta novamente para dados ao vivo.",
  };

  try {
    const parsed = JSON.parse(rawContent) as Record<string, unknown>;
    if (typeof parsed.totalReturned === "number") {
      summary.totalReturned = parsed.totalReturned;
    }
    if (typeof parsed.totalMatching === "number") {
      summary.totalMatching = parsed.totalMatching;
    }
    if (typeof parsed.totalOrders === "number") {
      summary.totalOrders = parsed.totalOrders;
    }
    if (typeof parsed.totalItems === "number") {
      summary.totalItems = parsed.totalItems;
    }
    if (typeof parsed.query === "string") {
      summary.query = parsed.query;
    }
    if (typeof parsed.error === "string") {
      summary.error = parsed.error;
    }
  } catch {
    // non-JSON tool payload; generic compacted summary is sufficient
  }

  return JSON.stringify(summary);
};

const capRecentToolContent = (rawContent: string): string => {
  if (rawContent.length <= MAX_RECENT_TOOL_CHARS) return rawContent;
  return compactToolContent(rawContent);
};

const estimateMessageChars = (msg: LlmMessage): number => {
  let chars = msg.content.length + 16;
  if (msg.role === "assistant" && msg.tool_calls?.length) {
    chars += JSON.stringify(msg.tool_calls).length;
  }
  return chars;
};

const estimateTurnChars = (messages: LlmMessage[]): number =>
  messages.reduce((sum, msg) => sum + estimateMessageChars(msg), 0);

interface NormalizedTurn {
  full: LlmMessage[];
  minimal: LlmMessage[];
}

/**
 * Converts a completed persisted turn into OpenAI-safe messages while strictly
 * enforcing that every `assistant(tool_calls)` is paired 1:1 with matching
 * `role: "tool"` messages (dropping corrupted/unmatched rounds instead of
 * triggering HTTP 400).
 */
const normalizeCompletedTurn = (
  turn: StoredChatMessage[],
  options: { compactTools: boolean },
): NormalizedTurn | null => {
  const userMsg = turn[0];
  const finalAssistant = turn.at(-1);
  if (
    !userMsg ||
    userMsg.role !== "user" ||
    !finalAssistant ||
    finalAssistant.role !== "assistant" ||
    finalAssistant.toolCalls?.length ||
    finalAssistant.content.trim().length === 0
  ) {
    return null;
  }

  const userLlm: LlmMessage = { role: "user", content: userMsg.content };
  const finalLlm: LlmMessage = {
    role: "assistant",
    content: finalAssistant.content,
  };
  const full: LlmMessage[] = [userLlm];

  let idx = 1;
  const lastMiddleIdx = turn.length - 1;

  while (idx < lastMiddleIdx) {
    const entry = turn[idx]!;

    if (entry.role === "assistant" && entry.toolCalls?.length) {
      const normalizedCalls: Array<ChatToolCall & { id: string }> =
        entry.toolCalls.map((call, callIdx) => ({
          ...call,
          id: call.id?.trim() || `hist_${entry.sequence}_${callIdx}`,
        }));

      const followingTools: StoredChatMessage[] = [];
      let cursor = idx + 1;
      while (cursor < lastMiddleIdx && turn[cursor]?.role === "tool") {
        followingTools.push(turn[cursor]!);
        cursor += 1;
      }

      const matchedToolMessages: LlmMessage[] = [];
      const usedToolIndices = new Set<number>();

      for (const call of normalizedCalls) {
        let matchIdx = followingTools.findIndex(
          (t, i) =>
            !usedToolIndices.has(i) &&
            Boolean(t.toolName) &&
            t.toolCallId?.trim() === call.id,
        );

        if (matchIdx === -1) {
          matchIdx = followingTools.findIndex(
            (t, i) =>
              !usedToolIndices.has(i) &&
              Boolean(t.toolName) &&
              !t.toolCallId?.trim() &&
              t.toolName === call.function.name,
          );
        }

        if (matchIdx === -1) {
          matchedToolMessages.length = 0;
          break;
        }

        usedToolIndices.add(matchIdx);
        const toolEntry = followingTools[matchIdx]!;
        matchedToolMessages.push({
          role: "tool",
          tool_name: toolEntry.toolName!,
          tool_call_id: call.id,
          content: options.compactTools
            ? compactToolContent(toolEntry.content)
            : capRecentToolContent(toolEntry.content),
        });
      }

      if (matchedToolMessages.length === normalizedCalls.length) {
        full.push({
          role: "assistant",
          content: entry.content,
          tool_calls: normalizedCalls,
        });
        full.push(...matchedToolMessages);
      }

      idx = cursor;
      continue;
    }

    // Skip orphan `tool` rows or unexpected intermediate entries
    idx += 1;
  }

  full.push(finalLlm);
  return { full, minimal: [userLlm, finalLlm] };
};

export const buildStatefulCuratorMessages = (
  input: BuildStatefulCuratorMessagesInput,
): LlmMessage[] => {
  const turns: StoredChatMessage[][] = [];

  for (const msg of input.storedMessages) {
    if (msg.role === "user") {
      turns.push([msg]);
    } else if (turns.length > 0) {
      turns[turns.length - 1]!.push(msg);
    }
  }

  const completedTurns = turns
    .filter((turn) => {
      const last = turn.at(-1);
      return (
        last?.role === "assistant" &&
        !last.toolCalls?.length &&
        last.content.trim().length > 0
      );
    })
    .slice(-MAX_STATEFUL_TURNS);

  const normalizedTurns = completedTurns
    .map((turn, idx) =>
      normalizeCompletedTurn(turn, {
        compactTools: idx < completedTurns.length - FULL_TOOL_DETAIL_TURNS,
      }),
    )
    .filter((turn): turn is NormalizedTurn => turn !== null);

  const budget = Math.max(
    0,
    Math.round(input.maxHistoryChars ?? DEFAULT_MAX_HISTORY_CHARS),
  );

  // Start with full (already tool-compacted on older turns) representation
  const selected: LlmMessage[][] = normalizedTurns.map((t) => t.full);
  let totalChars = selected.reduce(
    (sum, turnMsgs) => sum + estimateTurnChars(turnMsgs),
    0,
  );

  // Tier 1: If over budget, strip intermediate tool rounds from oldest turns first
  for (let i = 0; i < selected.length && totalChars > budget; i += 1) {
    const minimal = normalizedTurns[i]!.minimal;
    const currentChars = estimateTurnChars(selected[i]!);
    const minimalChars = estimateTurnChars(minimal);
    if (minimalChars < currentChars) {
      selected[i] = minimal;
      totalChars -= currentChars - minimalChars;
    }
  }

  // Tier 2: If still over budget, drop oldest turns until within budget
  while (selected.length > 0 && totalChars > budget) {
    const dropped = selected.shift()!;
    totalChars -= estimateTurnChars(dropped);
  }

  return [
    { role: "system", content: CURATOR_SYSTEM_PROMPT },
    ...selected.flat(),
    { role: "user", content: input.message.trim() },
  ];
};
