import { AiProviderError } from "@spinova/ai";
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
    });

    await expect(adapter.embed(["teste"])).rejects.toThrow(
      ChatServiceUnavailableError,
    );
  });

  it("streams chat chunks and maps TIMEOUT code to timeout message", async () => {
    const adapter = new SpinovaAiAdapter({
      embed: vi.fn(),
      streamChat: vi.fn().mockImplementation(async function* () {
        yield "Olá ";
        throw new AiProviderError("Idle timeout", {
          provider: "ollama",
          code: "TIMEOUT",
        });
      }),
    });

    const received: string[] = [];
    const consume = async () => {
      for await (const chunk of adapter.streamChat([
        { role: "user", content: "Oi" },
      ])) {
        received.push(chunk);
      }
    };

    await expect(consume()).rejects.toThrow("demorou demais");
    expect(received).toEqual(["Olá "]);
  });
});
