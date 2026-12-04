import type { AiStructuredProvider } from "@spinova/ai";

import type { IntentRouterPort } from "../../application/chat.ports.ts";
import type { ChatIntent } from "../../domain/chat-intent.ts";
import {
  ROUTER_JSON_SCHEMA,
  buildRouterMessages,
  mapRouterDecisionToIntent,
  parseRouterDecision,
} from "../../domain/chat-router.ts";
import type { ChatHistoryMessage } from "../../domain/chat.types.ts";

export interface OllamaIntentRouterOptions {
  timeoutMs?: number;
}

const DEFAULT_ROUTER_TIMEOUT_MS = 5_000;

export class OllamaIntentRouter implements IntentRouterPort {
  private readonly timeoutMs: number;

  constructor(
    private readonly provider: AiStructuredProvider,
    options: OllamaIntentRouterOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_ROUTER_TIMEOUT_MS;
  }

  async route(
    message: string,
    history: ChatHistoryMessage[],
    signal?: AbortSignal,
  ): Promise<ChatIntent | null> {
    if (signal?.aborted) return null;

    try {
      const raw = await this.provider.generateJson(
        buildRouterMessages(message, history),
        {
          schema: ROUTER_JSON_SCHEMA,
          temperature: 0,
          numPredict: 200,
          timeoutMs: this.timeoutMs,
        },
        signal,
      );

      const decision = parseRouterDecision(raw);
      if (!decision) {
        console.warn("[chat] Router returned invalid structured decision");
        return null;
      }

      return mapRouterDecisionToIntent(decision, message);
    } catch (error) {
      if (signal?.aborted) return null;
      console.warn(
        "[chat] Intent router failed; falling back to regex classifier",
        error,
      );
      return null;
    }
  }
}
