import { normalizeChatText } from "./chat-text.ts";

const MAX_ASSISTANT_ENTITIES = 4;
const MAX_ENTITY_LENGTH = 60;

const DASH_PAIR_LINE_RE =
  /^(?:(?:[-*•]|\d+[.)])\s*)?(?:\*\*([^*]{2,60})\*\*|([^—–\n]{2,60}?))\s*[—–]\s*(?:\*\*([^*]{2,60})\*\*|([^—–\n]+))$/;
const BOLD_DASH_PAIR_RE = /\*\*([^*\n]{2,60}?)\s*[—–]\s*([^*\n]{2,60}?)\*\*/g;
const BOLD_SPAN_RE = /\*\*([^*\n]{2,60})\*\*/g;
const LEADING_BOLD_RE = /^\*\*([^*\n]{2,60})\*\*/;
const NON_ENTITY_VALUE_RE =
  /^(?:r\$\s*\d|\d+\s*(?:dias?|horas?|mes(?:es)?|anos?|x|%|g|gramas?|cm|mm|unidades?)\b|\d+(?:[.,]\d+)?$)/i;
const NON_ENTITY_PROSE_START_RE =
  /^(?:um|uma|o|a|os|as|que|com|para|pra|ideal|perfeito|perfeita|excelente|otimo|otima|esta|este|esse|essa|voce|aqui|prazo|envio|entrega|edicao|vinil|disco|album)\b/;

const NON_ENTITY_TERMS = new Set([
  "em estoque", "esgotado", "indisponivel", "disponivel",
  "importado", "nacional", "pre-venda", "pre venda", "pronta entrega",
  "pix", "boleto", "cartao", "credito", "debito",
  "sedex", "pac", "frete", "frete gratis",
  "spinova", "spinova ai curator", "base spinova", "catalogo spinova",
  "suporte", "atendimento",
  "standard", "deluxe", "colored", "colorido",
  "vinil", "cd", "cassete", "cassette", "180g", "heavyweight",
  "atencao", "importante", "dica", "dicas", "observacao", "resumo", "nota", "aviso",
  "sim", "nao", "claro", "com certeza",
  "troca", "trocas", "devolucao", "devolucoes", "garantia", "reembolso", "estorno", "arrependimento",
  "politica", "prazo", "envio", "entrega", "embalagem", "rastreio", "rastreamento",
  "pedido", "pedidos",
]);

const cleanEntityPart = (raw: string): string =>
  raw
    .replace(/[*_`"'«»]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[,;:]+$/, "")
    .replace(/(?<![A-ZÀ-Ý]\.[A-ZÀ-Ý])\.$/, "")
    .trim();

const isLikelyEntityName = (candidate: string): boolean => {
  if (candidate.length < 2 || candidate.length > MAX_ENTITY_LENGTH) return false;
  if (candidate.endsWith(":") || candidate.includes("?")) return false;
  if (NON_ENTITY_VALUE_RE.test(candidate)) return false;
  return !NON_ENTITY_TERMS.has(normalizeChatText(candidate));
};

const trimDashRightSide = (raw: string): string | null => {
  const beforeDelimiter = raw.split(/[:|(\n!?]/)[0] ?? "";
  const beforeSentence =
    beforeDelimiter.split(/(?<!\b(?:St|Mr|Ms|Dr|Jr|Sr|[A-ZÀ-Ý]))\.\s+/)[0] ?? "";
  const cleaned = cleanEntityPart(beforeSentence);

  if (!isLikelyEntityName(cleaned)) return null;
  if (cleaned.length > 50 || cleaned.split(" ").length > 6) return null;

  const startsLowercase = /^[a-zà-ÿ]/.test(cleaned);
  if (
    startsLowercase &&
    NON_ENTITY_PROSE_START_RE.test(normalizeChatText(cleaned))
  ) {
    return null;
  }

  return cleaned;
};

export const extractAssistantEntities = (content: string): string[] => {
  const entities: string[] = [];
  const normalizedSeen: string[] = [];

  const addEntity = (entity: string) => {
    if (entities.length >= MAX_ASSISTANT_ENTITIES) return;
    const normalized = normalizeChatText(entity);
    if (
      normalizedSeen.some(
        (existing) => existing === normalized || existing.includes(normalized),
      )
    ) {
      return;
    }
    normalizedSeen.push(normalized);
    entities.push(entity);
  };

  for (const match of content.matchAll(BOLD_DASH_PAIR_RE)) {
    const left = cleanEntityPart(match[1] ?? "");
    const right = trimDashRightSide(match[2] ?? "");
    if (isLikelyEntityName(left) && right !== null) {
      addEntity(`${left} — ${right}`);
    }
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;

    const dashMatches = line.match(/[—–]/g);
    if (dashMatches?.length !== 1) continue;

    const hasBoldDashPair = BOLD_DASH_PAIR_RE.test(line);
    BOLD_DASH_PAIR_RE.lastIndex = 0;
    if (hasBoldDashPair) continue;

    const pairMatch = line.match(DASH_PAIR_LINE_RE);
    if (!pairMatch) continue;

    const isListLine = /^(?:[-*•]|\d+[.)])\s*/.test(line);
    const leftRaw = pairMatch[1] ?? pairMatch[2] ?? "";
    const rightRaw = pairMatch[3] ?? pairMatch[4] ?? "";

    const leftBoldMatches = [...leftRaw.matchAll(BOLD_SPAN_RE)];
    const hasLeftBold = Boolean(pairMatch[1]) || leftBoldMatches.length > 0;
    const leftCandidate = cleanEntityPart(
      leftBoldMatches.length > 0
        ? leftBoldMatches[leftBoldMatches.length - 1]![1]!
        : leftRaw,
    );
    const leadingRightBold = rightRaw.trim().match(LEADING_BOLD_RE);
    const rightCandidate = trimDashRightSide(
      leadingRightBold ? leadingRightBold[1]! : rightRaw,
    );
    const rightStartsCapitalOrDigit =
      rightCandidate !== null && /^[A-ZÀ-Ý0-9]/.test(rightCandidate);

    if (
      isLikelyEntityName(leftCandidate) &&
      rightCandidate !== null &&
      (hasLeftBold || isListLine || rightStartsCapitalOrDigit)
    ) {
      addEntity(`${leftCandidate} — ${rightCandidate}`);
    }
  }

  for (const match of content.matchAll(BOLD_SPAN_RE)) {
    const candidate = cleanEntityPart(match[1] ?? "");
    if (isLikelyEntityName(candidate)) {
      addEntity(candidate);
    }
  }

  return entities;
};
