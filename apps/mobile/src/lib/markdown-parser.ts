export type InlineToken =
  | { type: "text"; value: string }
  | { type: "bold"; value: string }
  | { type: "italic"; value: string }
  | { type: "code"; value: string }
  | { type: "link"; label: string; url: string };

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; content: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: Array<{ index: string; content: string }> }
  | { type: "paragraph"; content: string };

const INLINE_PATTERN =
  /(\*\*[^*\n]+?\*\*|`[^`\n]+?`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*[^*\n]+?\*|(?:^|(?<=\s))_[^_\n]+?_(?=$|[\s.,!?;:]))/g;

export function parseInlineMarkdown(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;

  INLINE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null = INLINE_PATTERN.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }

    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push({ type: "bold", value: raw.slice(2, -2) });
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push({ type: "code", value: raw.slice(1, -1) });
    } else if (raw.startsWith("[") && match[2] && match[3]) {
      tokens.push({ type: "link", label: match[2], url: match[3] });
    } else {
      tokens.push({ type: "italic", value: raw.slice(1, -1) });
    }

    lastIndex = match.index + raw.length;
    match = INLINE_PATTERN.exec(text);
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }

  return tokens;
}

const isBlockStart = (trimmed: string) =>
  trimmed.length === 0 ||
  /^#{1,3}\s+/.test(trimmed) ||
  /^[-*•]\s+/.test(trimmed) ||
  /^\d+\.\s+/.test(trimmed);

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading?.[1] && heading[2]) {
      blocks.push({
        type: "heading",
        level: heading[1].length as 1 | 2 | 3,
        content: heading[2].trim(),
      });
      i += 1;
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test((lines[i] ?? "").trim())) {
        items.push((lines[i] ?? "").trim().replace(/^[-*•]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: Array<{ index: string; content: string }> = [];
      while (i < lines.length) {
        const m = /^(\d+)\.\s+(.+)$/.exec((lines[i] ?? "").trim());
        if (!m?.[1] || !m[2]) break;
        items.push({ index: m[1], content: m[2] });
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    const paragraphLines = [line];
    i += 1;
    while (i < lines.length && !isBlockStart((lines[i] ?? "").trim())) {
      paragraphLines.push(lines[i] ?? "");
      i += 1;
    }
    blocks.push({ type: "paragraph", content: paragraphLines.join("\n") });
  }

  return blocks;
}
