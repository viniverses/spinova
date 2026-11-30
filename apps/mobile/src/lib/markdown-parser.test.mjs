import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from "./markdown-parser.ts";

describe("parseInlineMarkdown", () => {
  it("parses bold, italic, bold-italic, strike, code, and links", () => {
    const tokens = parseInlineMarkdown(
      "Olá **vinil** com *som* e ***180g***, ~~antigo~~, `SKU-1` e [Spinova](https://spinova.com.br).",
    );

    assert.deepEqual(tokens, [
      { type: "text", value: "Olá " },
      { type: "bold", value: "vinil" },
      { type: "text", value: " com " },
      { type: "italic", value: "som" },
      { type: "text", value: " e " },
      { type: "bold-italic", value: "180g" },
      { type: "text", value: ", " },
      { type: "strike", value: "antigo" },
      { type: "text", value: ", " },
      { type: "code", value: "SKU-1" },
      { type: "text", value: " e " },
      { type: "link", label: "Spinova", url: "https://spinova.com.br" },
      { type: "text", value: "." },
    ]);
  });

  it("handles incomplete streaming syntax without throwing", () => {
    const tokens = parseInlineMarkdown("Prazo de **entrega em até");
    assert.deepEqual(tokens, [
      { type: "text", value: "Prazo de **entrega em até" },
    ]);
  });
});

describe("parseMarkdownBlocks", () => {
  it("parses headings, lists, blockquotes, hr, and fenced code blocks", () => {
    const md = [
      "## Envios",
      "",
      "- SEDEX: 1 a 3 dias",
      "- PAC: econômico",
      "",
      "1. Escolha o disco",
      "2. Finalize o pedido",
      "",
      "> Embalagem Mailing Armor",
      "",
      "---",
      "",
      "```json",
      '{"ok": true}',
      "```",
    ].join("\n");

    const blocks = parseMarkdownBlocks(md);
    assert.deepEqual(blocks, [
      { type: "heading", level: 2, content: "Envios" },
      { type: "ul", items: ["SEDEX: 1 a 3 dias", "PAC: econômico"] },
      {
        type: "ol",
        items: [
          { index: "1", content: "Escolha o disco" },
          { index: "2", content: "Finalize o pedido" },
        ],
      },
      { type: "blockquote", content: "Embalagem Mailing Armor" },
      { type: "hr" },
      { type: "code-block", language: "json", content: '{"ok": true}' },
    ]);
  });

  it("handles unclosed code blocks gracefully during streaming", () => {
    const blocks = parseMarkdownBlocks("```ts\nconst x = 1;");
    assert.deepEqual(blocks, [
      { type: "code-block", language: "ts", content: "const x = 1;" },
    ]);
  });
});
