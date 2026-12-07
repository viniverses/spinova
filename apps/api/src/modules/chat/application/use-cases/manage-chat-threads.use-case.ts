import { ChatThreadNotFoundError } from "../../domain/chat.errors.ts";
import type {
  ChatRecommendedProduct,
  ChatThreadSummary,
  ChatThreadUiMessage,
  StoredChatMessage,
} from "../../domain/chat.types.ts";
import type { ChatCatalogPort, ChatThreadStorePort } from "../chat.ports.ts";

export interface ChatThreadDetail {
  thread: ChatThreadSummary;
  messages: ChatThreadUiMessage[];
}

export interface ManageChatThreads {
  listThreads(userId: string, limit?: number): Promise<ChatThreadSummary[]>;
  getThread(threadId: string, userId: string): Promise<ChatThreadDetail>;
  ensureThreadExists(threadId: string, userId: string): Promise<void>;
  deleteThread(threadId: string, userId: string): Promise<void>;
}

export const mapStoredMessagesToUi = (
  stored: StoredChatMessage[],
): ChatThreadUiMessage[] => {
  const uiMessages: ChatThreadUiMessage[] = [];

  for (const msg of stored) {
    if (msg.role === "user") {
      uiMessages.push({
        id: msg.id,
        role: "user",
        content: msg.content,
        createdAt: msg.createdAt,
        sources: [],
        products: [],
      });
      continue;
    }

    if (
      msg.role === "assistant" &&
      (!msg.toolCalls || msg.toolCalls.length === 0) &&
      msg.content.trim().length > 0
    ) {
      uiMessages.push({
        id: msg.id,
        role: "assistant",
        content: msg.content,
        createdAt: msg.createdAt,
        sources: msg.sources ?? [],
        products: msg.products ?? [],
      });
    }
  }

  return uiMessages;
};

export class ManageChatThreadsUseCase implements ManageChatThreads {
  constructor(
    private readonly threadStore: ChatThreadStorePort,
    private readonly catalog?: Pick<ChatCatalogPort, "findByIds">,
  ) {}

  async listThreads(
    userId: string,
    limit?: number,
  ): Promise<ChatThreadSummary[]> {
    return this.threadStore.listThreads(userId, limit);
  }

  async getThread(threadId: string, userId: string): Promise<ChatThreadDetail> {
    const thread = await this.threadStore.findThreadById(threadId, userId);
    if (!thread) {
      throw new ChatThreadNotFoundError();
    }

    const storedMessages = await this.threadStore.getMessages(threadId, userId);
    const uiMessages = mapStoredMessagesToUi(storedMessages);

    return {
      thread,
      messages: await this.hydrateMessageProducts(uiMessages),
    };
  }

  private async hydrateMessageProducts(
    messages: ChatThreadUiMessage[],
  ): Promise<ChatThreadUiMessage[]> {
    if (!this.catalog) return messages;

    const productIds = [
      ...new Set(
        messages.flatMap((msg) => msg.products.map((product) => product.id)),
      ),
    ];
    if (productIds.length === 0) return messages;

    const liveProducts: ChatRecommendedProduct[] = await this.catalog
      .findByIds(productIds)
      .catch((error) => {
        console.warn("[chat] Failed to hydrate thread product cards", error);
        return [];
      });

    if (liveProducts.length === 0) return messages;

    const liveById = new Map(liveProducts.map((p) => [p.id, p]));

    return messages.map((msg) =>
      msg.products.length === 0
        ? msg
        : {
            ...msg,
            products: msg.products.map(
              (snapshot) => liveById.get(snapshot.id) ?? snapshot,
            ),
          },
    );
  }

  async ensureThreadExists(threadId: string, userId: string): Promise<void> {
    const thread = await this.threadStore.findThreadById(threadId, userId);
    if (!thread) {
      throw new ChatThreadNotFoundError();
    }
  }

  async deleteThread(threadId: string, userId: string): Promise<void> {
    const deleted = await this.threadStore.deleteThread(threadId, userId);
    if (!deleted) {
      throw new ChatThreadNotFoundError();
    }
  }
}
