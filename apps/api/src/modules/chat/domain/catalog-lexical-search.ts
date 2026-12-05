const MAX_SEARCH_TERMS = 10;
const MAX_PHRASE_TOKENS = 6;
export const MIN_MATCH_SCORE = 1.2;
const HIGH_CONFIDENCE_SCORE = 4.0;
const RELATIVE_SCORE_RATIO = 0.4;

const PT_STOPWORDS = new Set([
  "acessiveis",
  "acessivel",
  "ai",
  "ainda",
  "album",
  "albuns",
  "algo",
  "algum",
  "alguma",
  "algumas",
  "alguns",
  "alta",
  "altas",
  "alto",
  "altos",
  "amigo",
  "aqui",
  "as",
  "baixa",
  "baixas",
  "baixo",
  "baixos",
  "barata",
  "baratas",
  "baratinha",
  "baratinho",
  "barato",
  "baratos",
  "boa",
  "bom",
  "buscando",
  "busco",
  "caras",
  "caro",
  "caros",
  "cassete",
  "cassetes",
  "catalog",
  "catalogo",
  "catalogue",
  "cd",
  "cds",
  "cheap",
  "cheaper",
  "cheapest",
  "colorida",
  "coloridas",
  "colorido",
  "coloridos",
  "com",
  "como",
  "comprar",
  "custa",
  "da",
  "dar",
  "das",
  "de",
  "dela",
  "dele",
  "deluxe",
  "desconto",
  "descontos",
  "disco",
  "discos",
  "discount",
  "discounts",
  "disponiveis",
  "disponivel",
  "do",
  "dos",
  "economica",
  "economicas",
  "economico",
  "economicos",
  "edicao",
  "edicoes",
  "em",
  "essa",
  "esse",
  "esta",
  "este",
  "estoque",
  "expensive",
  "favor",
  "gostaria",
  "importada",
  "importadas",
  "importado",
  "importados",
  "indica",
  "indique",
  "isso",
  "item",
  "itens",
  "ja",
  "lancamento",
  "lancamentos",
  "latest",
  "least",
  "loja",
  "lp",
  "lps",
  "maior",
  "maiores",
  "mais",
  "me",
  "melhor",
  "melhores",
  "menor",
  "menores",
  "most",
  "muito",
  "na",
  "nacionais",
  "nacional",
  "nao",
  "nas",
  "newest",
  "nos",
  "nova",
  "novas",
  "novidade",
  "novidades",
  "novo",
  "novos",
  "oferta",
  "ofertas",
  "offer",
  "offers",
  "oi",
  "ola",
  "onde",
  "os",
  "ou",
  "outra",
  "outras",
  "outro",
  "outros",
  "para",
  "pela",
  "pelo",
  "pode",
  "poderia",
  "por",
  "porque",
  "posso",
  "pra",
  "preco",
  "precos",
  "price",
  "prices",
  "procurando",
  "procuro",
  "product",
  "products",
  "produto",
  "produtos",
  "promocao",
  "promocoes",
  "quais",
  "qual",
  "quando",
  "quanto",
  "que",
  "queria",
  "quero",
  "recente",
  "recentes",
  "recomenda",
  "recomende",
  "release",
  "releases",
  "saber",
  "sale",
  "se",
  "sem",
  "ser",
  "shop",
  "sim",
  "sobre",
  "spinova",
  "standard",
  "store",
  "sugere",
  "sugira",
  "tambem",
  "tem",
  "ter",
  "tudo",
  "um",
  "uma",
  "umas",
  "uns",
  "valor",
  "valores",
  "vende",
  "vendem",
  "ver",
  "vinil",
  "vinis",
  "vinyl",
  "vinyls",
  "voce",
  "voces",
]);

const GENERIC_SINGLE_TOKENS = new Set([
  "and",
  "are",
  "for",
  "from",
  "that",
  "the",
  "this",
  "with",
  "you",
  "your",
]);

const ALPHANUMERIC_TERM_RE = /^[\p{L}\p{N}]+$/u;
const TOKEN_MATCH_RE =
  /(?:[\p{L}]\.){2,}[\p{L}]?|[\p{L}\p{N}$]+(?:[-&][\p{L}\p{N}$]+)*/gu;

const stripAccents = (text: string): string =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export const escapeLikePattern = (value: string): string =>
  value.replace(/[\\%_]/g, "\\$&");

export const escapeRegexPattern = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const isShortAlphanumericTerm = (term: string): boolean =>
  term.length <= 3 && ALPHANUMERIC_TERM_RE.test(term);

export interface LexicalSearchTerms {
  phrase: string;
  terms: string[];
  genreTerms: string[];
}

const tokenizeSegment = (segment: string): string[] => {
  const matches = segment.toLowerCase().match(TOKEN_MATCH_RE) ?? [];
  return matches.filter(
    (token) => token.length >= 2 && !PT_STOPWORDS.has(stripAccents(token)),
  );
};

export const extractLexicalSearchTerms = (
  query: string,
): LexicalSearchTerms => {
  const segments = query
    .split(/\r?\n+/)
    .map(tokenizeSegment)
    .filter((tokens) => tokens.length > 0);

  if (segments.length === 0) {
    return { phrase: "", terms: [], genreTerms: [] };
  }

  // Prioritize the latest non-empty segment (important for multi-line queries).
  const orderedSegments = [...segments].reverse();
  const primaryTokens = orderedSegments[0]!;
  const phrase = primaryTokens.join(" ");

  if (phrase.length < 2) {
    return { phrase: "", terms: [], genreTerms: [] };
  }

  const terms: string[] = [];
  const seen = new Set<string>();
  const pushTerm = (term: string, maxLimit = MAX_SEARCH_TERMS) => {
    if (terms.length >= maxLimit) return;
    if (term.length < 2 || seen.has(term)) return;
    seen.add(term);
    terms.push(term);
  };

  // 1. Primary phrase (skip full-sentence phrases when the turn is very long)
  if (primaryTokens.length <= MAX_PHRASE_TOKENS) {
    pushTerm(phrase);
  }

  // 2. Collect candidate bigrams (never crossing line boundaries) and single tokens
  const bigramCandidates: string[] = [];
  const singleCandidates: string[] = [];

  for (const tokens of orderedSegments) {
    if (tokens.length >= 3) {
      const segmentBigrams: string[] = [];
      for (let i = 0; i < tokens.length - 1; i++) {
        const left = tokens[i]!;
        const right = tokens[i + 1]!;
        if (
          GENERIC_SINGLE_TOKENS.has(left) &&
          GENERIC_SINGLE_TOKENS.has(right)
        ) {
          continue;
        }
        segmentBigrams.push(`${left} ${right}`);
      }
      let start = 0;
      let end = segmentBigrams.length - 1;
      while (start <= end) {
        bigramCandidates.push(segmentBigrams[start]!);
        if (end !== start) {
          bigramCandidates.push(segmentBigrams[end]!);
        }
        start++;
        end--;
      }
    } else if (tokens.length === 2 && tokens !== primaryTokens) {
      bigramCandidates.push(tokens.join(" "));
    }

    if (tokens.length >= 2 || tokens !== primaryTokens) {
      const distinctive = tokens
        .filter(
          (token) => token.length >= 3 && !GENERIC_SINGLE_TOKENS.has(token),
        )
        .sort((a, b) => b.length - a.length);
      singleCandidates.push(...distinctive);
    }
  }

  const singleReserve = Math.min(singleCandidates.length, 4);
  const bigramLimit = Math.max(terms.length, MAX_SEARCH_TERMS - singleReserve);

  for (const bigram of bigramCandidates) {
    pushTerm(bigram, bigramLimit);
  }

  for (const token of singleCandidates) {
    pushTerm(token);
  }

  for (const bigram of bigramCandidates) {
    pushTerm(bigram);
  }

  for (const term of [...terms]) {
    const asciiTerm = stripAccents(term);
    if (asciiTerm !== term) {
      pushTerm(asciiTerm);
    }
  }

  const genreTermSet = new Set<string>();
  for (const term of terms) {
    if (term.length < 3) continue;
    genreTermSet.add(term);
    if (term.includes("-")) {
      genreTermSet.add(term.replace(/-/g, " "));
    } else if (term.includes(" ")) {
      genreTermSet.add(term.replace(/\s+/g, "-"));
    }
  }

  return { phrase, terms, genreTerms: [...genreTermSet] };
};

export const filterScoredCatalogMatches = <T extends { matchScore: number }>(
  rows: T[],
  limit: number,
): T[] => {
  if (rows.length === 0 || limit <= 0) return [];

  const topScore = rows[0]!.matchScore;
  const threshold =
    topScore >= HIGH_CONFIDENCE_SCORE
      ? Math.max(MIN_MATCH_SCORE, topScore * RELATIVE_SCORE_RATIO)
      : MIN_MATCH_SCORE;

  return rows.filter((row) => row.matchScore >= threshold).slice(0, limit);
};
