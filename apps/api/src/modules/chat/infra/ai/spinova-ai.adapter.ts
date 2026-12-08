import {
  AiProviderError,
  type AiChatProvider,
  type AiEmbeddingProvider,
} from "@spinova/ai";

import type { EmbeddingPort, LlmChatPort } from "../../application/chat.ports.ts";
import { ChatServiceUnavailableError } from "../../domain/chat.errors.ts";
import type {
  ChatLlmStreamChunk,
  ChatLlmTurnOptions,
  LlmMessage,
} from "../../domain/chat.types.ts";

export type SpinovaAiProvider = AiChatProvider & AiEmbeddingProvider;

const toUserFacingError = (
  error: AiProviderError,
  logError = true,
): ChatServiceUnavailableError => {
  if (logError) {
    console.error("[chat] AI provider error", {
      code: error.code,
      statusCode: error.statusCode,
      message: error.message,
    });
  }

  return new ChatServiceUnavailableError(
    error.code === "TIMEOUT"
      ? "O assistente demorou demais para responder. Tente novamente em instantes."
      : "O serviço de IA está indisponível no momento. Tente novamente em instantes.",
  );
};

export class SpinovaAiAdapter implements LlmChatPort, EmbeddingPort {
  constructor(private readonly provider: SpinovaAiProvider) {}

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    try {
      return await this.provider.embed(texts, signal);
    } catch (error) {
      if (error instanceof AiProviderError) throw toUserFacingError(error, false);
      throw error;
    }
  }

  async *streamChatTurn(
    messages: LlmMessage[],
    options?: ChatLlmTurnOptions,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatLlmStreamChunk, void, unknown> {
    try {
      for await (const chunk of this.provider.streamChatTurn(
        messages,
        options,
        signal,
      )) {
        yield chunk;
      }
    } catch (error) {
      if (error instanceof AiProviderError) throw toUserFacingError(error);
      throw error;
    }
  }
}
