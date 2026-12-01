import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { drainSseBuffer, parseSseFrame } from "./sse-parser.ts";

describe("parseSseFrame", () => {
  it("parses event and JSON data lines while ignoring comments", () => {
    const frame = parseSseFrame(
      ': keep-alive\nevent: delta\ndata: {"content":"Olá"}',
    );

    assert.deepEqual(frame, {
      event: "delta",
      data: { content: "Olá" },
    });
  });

  it("returns null for malformed JSON payloads", () => {
    assert.equal(parseSseFrame("event: delta\ndata: {broken"), null);
  });
});

describe("drainSseBuffer", () => {
  it("handles chunked frames, CRLF delimiters, and final flush", () => {
    const first = drainSseBuffer(
      'event: delta\r\ndata: {"content":"Oi "}\r\n\r\nevent: del',
      false,
    );

    assert.deepEqual(first.frames, [
      { event: "delta", data: { content: "Oi " } },
    ]);
    assert.equal(first.remainder, "event: del");

    const second = drainSseBuffer(
      `${first.remainder}ta\ndata: {"content":"Spinova"}\n\nevent: done\ndata: {}`,
      true,
    );

    assert.deepEqual(second.frames, [
      { event: "delta", data: { content: "Spinova" } },
      { event: "done", data: {} },
    ]);
    assert.equal(second.remainder, "");
  });
});
