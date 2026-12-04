import { AiProviderError, type AiChatStreamChunk } from "@spinova/ai";
import { describe, expect, it, vi } from "vitest";

import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import { SpinovaAiAdapter } from "./spinova-ai.adapter.ts";

describe("SpinovaAiAdapter", () => {
  it("translates AiProviderError UNAVAILABLE to ChatServiceUnavailableError", async () => {
    const adapter = new SpinovaAiAdapter({
      embed: vi.fn().mockRejectedValue(
        new AiProviderError("Connection refused", {
          provider: "ollama",
          code: "UNAVAILABLE",
        }),
      ),
      streamChat: vi.fn(),
      streamChatTurn: vi.fn(),
    });

    await expect(adapter.embed(["teste"])).rejects.toThrow(
      ChatServiceUnavailableError,
    );
  });

  it("streams delta and tool_calls chunks and maps TIMEOUT code to timeout message", async () => {
    const adapter = new SpinovaAiAdapter({
      embed: vi.fn(),
      streamChat: vi.fn(),
      streamChatTurn: vi.fn().mockImplementation(async function* () {
        yield {
          type: "tool_calls",
          toolCalls: [
            { function: { name: "query_catalog", arguments: { sortBy: "price_asc" } } },
          ],
        } satisfies AiChatStreamChunk;
        yield { type: "delta", content: "Olá " } satisfies AiChatStreamChunk;
        throw new AiProviderError("Idle timeout", {
          provider: "ollama",
          code: "TIMEOUT",
        });
      }),
    });

    const received: AiChatStreamChunk[] = [];
    const consume = async () => {
      for await (const chunk of adapter.streamChatTurn([
        { role: "user", content: "Oi" },
      ])) {
        received.push(chunk);
      }
    };

    await expect(consume()).rejects.toThrow("demorou demais");
    expect(received).toEqual([
      {
        type: "tool_calls",
        toolCalls: [
          {
            function: {
              name: "query_catalog",
              arguments: { sortBy: "price_asc" },
            },
          },
        ],
      },
      { type: "delta", content: "Olá " },
    ]);
  });
});
