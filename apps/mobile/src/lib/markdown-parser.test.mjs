import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from "./markdown-parser.ts";

describe("parseInlineMarkdown", () => {
  it("parses bold, italic, code, and links", () => {
    const tokens = parseInlineMarkdown(
      "Olá **vinil** com *som*, `SKU-1` e [Spinova](https://spinova.com.br).",
    );

    assert.deepEqual(tokens, [
      { type: "text", value: "Olá " },
      { type: "bold", value: "vinil" },
      { type: "text", value: " com " },
      { type: "italic", value: "som" },
      { type: "text", value: ", " },
      { type: "code", value: "SKU-1" },
      { type: "text", value: " e " },
      { type: "link", label: "Spinova", url: "https://spinova.com.br" },
      { type: "text", value: "." },
    ]);
  });

  it("handles incomplete streaming syntax without throwing", () => {
    assert.deepEqual(parseInlineMarkdown("Prazo de **entrega em até"), [
      { type: "text", value: "Prazo de **entrega em até" },
    ]);
  });
});

describe("parseMarkdownBlocks", () => {
  it("parses headings, lists, and paragraphs", () => {
    const md = [
      "## Envios",
      "",
      "- SEDEX: 1 a 3 dias",
      "- PAC: econômico",
      "",
      "1. Escolha o disco",
      "2. Finalize o pedido",
    ].join("\n");

    assert.deepEqual(parseMarkdownBlocks(md), [
      { type: "heading", level: 2, content: "Envios" },
      { type: "ul", items: ["SEDEX: 1 a 3 dias", "PAC: econômico"] },
      {
        type: "ol",
        items: [
          { index: "1", content: "Escolha o disco" },
          { index: "2", content: "Finalize o pedido" },
        ],
      },
    ]);
  });
});
