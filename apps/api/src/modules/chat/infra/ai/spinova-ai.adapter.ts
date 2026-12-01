import {
  AiProviderError,
  type AiChatProvider,
  type AiEmbeddingProvider,
} from "@spinova/ai";

import type { EmbeddingPort, LlmChatPort } from "../../application/chat.ports.ts";
import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import type { LlmMessage } from "../../domain/chat.types.ts";

export type SpinovaAiProvider = AiChatProvider & AiEmbeddingProvider;

const toUserFacingError = (error: AiProviderError): ChatServiceUnavailableError =>
  new ChatServiceUnavailableError(
    error.code === "TIMEOUT"
      ? "O assistente demorou demais para responder. Tente novamente em instantes."
      : "O servidor de IA (Ollama) está indisponível no momento. Tente novamente em instantes.",
  );

export class SpinovaAiAdapter implements LlmChatPort, EmbeddingPort {
  constructor(private readonly provider: SpinovaAiProvider) {}

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    try {
      return await this.provider.embed(texts, signal);
    } catch (error) {
      if (error instanceof AiProviderError) throw toUserFacingError(error);
      throw error;
    }
  }

  async *streamChat(
    messages: LlmMessage[],
    signal?: AbortSignal,
  ): AsyncGenerator<string, void, unknown> {
    try {
      for await (const chunk of this.provider.streamChat(messages, signal)) {
        yield chunk;
      }
    } catch (error) {
      if (error instanceof AiProviderError) throw toUserFacingError(error);
      throw error;
    }
  }
}
