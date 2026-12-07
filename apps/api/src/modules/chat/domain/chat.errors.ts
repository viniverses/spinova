import { DomainError } from "../../../shared/errors/domain.ts";

export class ChatServiceUnavailableError extends DomainError<"CHAT_SERVICE_UNAVAILABLE"> {
  public readonly code = "CHAT_SERVICE_UNAVAILABLE" as const;

  constructor(message = "The AI assistant is temporarily unavailable.") {
    super(message);
  }
}

export class ChatThreadNotFoundError extends DomainError<"CHAT_THREAD_NOT_FOUND"> {
  public readonly code = "CHAT_THREAD_NOT_FOUND" as const;

  constructor(message = "Conversa não encontrada.") {
    super(message);
  }
}
