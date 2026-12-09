import { describe, expect, it, vi } from "vitest";

import { AiClient, toOpenAiMessages } from "./client.ts";
import type { AiClientOverrides } from "./types.ts";

const makeSseStream = (chunks: Array<Record<string, unknown> | "[DONE]">) => {
  const encoder = new TextEncoder();
  const payload = chunks
    .map((chunk) =>
      chunk === "[DONE]"
        ? "data: [DONE]\n\n"
        : `data: ${JSON.stringify(chunk)}\n\n`,
    )
    .join("");

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
};

const makeClient = (
  fetchImpl: typeof fetch,
  overrides: AiClientOverrides = {},
) =>
  new AiClient({
    chat: {
      baseUrl: "http://localhost:11434/v1",
      apiKey: "test-key",
      model: "qwen2.5:7b",
      timeoutMs: 5000,
      ...overrides.chat,
    },
    embed: {
      baseUrl: "http://localhost:11434/v1",
      apiKey: "test-key",
      model: "nomic-embed-text",
      timeoutMs: 5000,
      ...overrides.embed,
    },
    fetchImpl,
  });

describe("toOpenAiMessages", () => {
  it("maps system, user, assistant tool_calls, and tool messages with matched tool_call_ids", () => {
    const mapped = toOpenAiMessages([
      { role: "system", content: "System" },
      { role: "user", content: "Mais barato e mais caro?" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "call-explicit",
            function: { name: "query_catalog", arguments: { sortBy: "price_asc" } },
          },
          {
            function: { name: "query_catalog", arguments: { sortBy: "price_desc" } },
          },
        ],
      },
      {
        role: "tool",
        tool_name: "query_catalog",
        tool_call_id: "call-explicit",
        content: '{"totalReturned":2}',
      },
      {
        role: "tool",
        tool_name: "query_catalog",
        content: '{"totalReturned":2}',
      },
    ]);

    expect(mapped).toEqual([
      { role: "system", content: "System" },
      { role: "user", content: "Mais barato e mais caro?" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-explicit",
            type: "function",
            function: {
              name: "query_catalog",
              arguments: '{"sortBy":"price_asc"}',
            },
          },
          {
            id: "call_2_1",
            type: "function",
            function: {
              name: "query_catalog",
              arguments: '{"sortBy":"price_desc"}',
            },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "call-explicit",
        content: '{"totalReturned":2}',
      },
      {
        role: "tool",
        tool_call_id: "call_2_1",
        content: '{"totalReturned":2}',
      },
    ]);
  });
});

describe("AiClient", () => {
  it("calls /embeddings via OpenAI SDK, sorts by index, and forwards optional dimensions", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          object: "list",
          data: [
            { object: "embedding", index: 1, embedding: [0.9, 0.1] },
            { object: "embedding", index: 0, embedding: [0.5, -0.25] },
          ],
          model: "text-embedding-3-small",
          usage: { prompt_tokens: 4, total_tokens: 4 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch, {
      embed: {
        baseUrl: "http://localhost:11434/v1/",
        model: "text-embedding-3-small",
        dimensions: 768,
      },
    });

    const vectors = await client.embed(["vinil 180g", "frete"]);
    expect(vectors).toEqual([
      [0.5, -0.25],
      [0.9, 0.1],
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:11434/v1/embeddings",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body),
    ) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "text-embedding-3-small",
      input: ["vinil 180g", "frete"],
      dimensions: 768,
    });
  });

  it("throws AiProviderError with HTTP_ERROR on non-2xx responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { message: "model not found", type: "invalid_request_error" },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      ),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch);

    await expect(client.embed(["teste"])).rejects.toMatchObject({
      name: "AiProviderError",
      code: "HTTP_ERROR",
      statusCode: 404,
    });
  });

  it("throws INVALID_RESPONSE when /embeddings returns mismatched vector count", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          object: "list",
          data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2] }],
          model: "nomic-embed-text",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch);

    await expect(client.embed(["a", "b"])).rejects.toMatchObject({
      name: "AiProviderError",
      code: "INVALID_RESPONSE",
    });

    const badVectorClient = makeClient(
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            object: "list",
            data: [{ object: "embedding", index: 0, embedding: [] }],
            model: "nomic-embed-text",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ) as unknown as typeof fetch,
    );

    await expect(badVectorClient.embed(["a"])).rejects.toMatchObject({
      name: "AiProviderError",
      code: "INVALID_RESPONSE",
    });
  });

  it("uses embed.timeoutMs independently of chat.timeoutMs for /embeddings", async () => {
    const fetchMock = vi.fn().mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(
              init.signal?.reason ??
                new DOMException("Timed out", "TimeoutError"),
            );
          });
        }),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch, {
      chat: { timeoutMs: 5000 },
      embed: { timeoutMs: 30 },
    });

    await expect(client.embed(["teste"])).rejects.toMatchObject({
      name: "AiProviderError",
      code: "TIMEOUT",
    });
  });

  it("streams text deltas from /chat/completions SSE", async () => {
    const body = makeSseStream([
      {
        id: "chatcmpl-1",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: "Oi, " },
            finish_reason: null,
          },
        ],
      },
      {
        id: "chatcmpl-1",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [
          { index: 0, delta: { content: "colecionador!" }, finish_reason: null },
        ],
      },
      {
        id: "chatcmpl-1",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      },
      "[DONE]",
    ]);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch);

    const deltas: string[] = [];
    for await (const chunk of client.streamChatTurn([
      { role: "user", content: "Olá" },
    ])) {
      if (chunk.type === "delta") deltas.push(chunk.content);
    }

    expect(deltas.join("")).toBe("Oi, colecionador!");
  });

  it("assembles streamed parallel tool_calls across incremental chunks and sends tools payload", async () => {
    const body = makeSseStream([
      {
        id: "chatcmpl-2",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              content: "Vou consultar...",
              tool_calls: [
                {
                  index: 0,
                  id: "call-1",
                  type: "function",
                  function: { name: "query_catalog", arguments: '{"sortBy":' },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      },
      {
        id: "chatcmpl-2",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  function: {
                    arguments: '"price_asc","format":"vinyl","limit":2}',
                  },
                },
                {
                  index: 1,
                  id: "call-2",
                  type: "function",
                  function: {
                    name: "query_catalog",
                    arguments: '{"sortBy":"price_desc","limit":2}',
                  },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      },
      {
        id: "chatcmpl-2",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      },
      "[DONE]",
    ]);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch);

    const chunks = [];
    for await (const chunk of client.streamChatTurn(
      [{ role: "user", content: "Qual o vinil mais barato e o mais caro?" }],
      {
        temperature: 0,
        tools: [
          {
            type: "function",
            function: {
              name: "query_catalog",
              description: "Consulta catálogo",
              parameters: { type: "object", properties: {} },
            },
          },
        ],
      },
    )) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([
      {
        type: "tool_calls",
        toolCalls: [
          {
            id: "call-1",
            function: {
              name: "query_catalog",
              arguments: { sortBy: "price_asc", format: "vinyl", limit: 2 },
            },
          },
          {
            id: "call-2",
            function: {
              name: "query_catalog",
              arguments: { sortBy: "price_desc", limit: 2 },
            },
          },
        ],
      },
    ]);

    const sentBody = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body),
    ) as Record<string, unknown>;
    expect(sentBody.stream).toBe(true);
    expect(sentBody.tool_choice).toBe("auto");
    expect(sentBody.temperature).toBe(0);
    expect(Array.isArray(sentBody.tools)).toBe(true);
  });

  it("preserves parseError on malformed or token-truncated JSON tool arguments", async () => {
    const body = makeSseStream([
      {
        id: "chatcmpl-3",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call-bad",
                  type: "function",
                  function: { name: "query_catalog", arguments: "{broken-json" },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
      "[DONE]",
    ]);

    const client = makeClient(
      vi.fn().mockResolvedValue(
        new Response(body, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      ) as unknown as typeof fetch,
    );

    const chunks = [];
    for await (const chunk of client.streamChatTurn([
      { role: "user", content: "Meus pedidos" },
    ])) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([
      {
        type: "tool_calls",
        toolCalls: [
          {
            id: "call-bad",
            function: { name: "query_catalog", arguments: {} },
            parseError: expect.stringContaining("malformados"),
          },
        ],
      },
    ]);

    const truncatedBody = makeSseStream([
      {
        id: "chatcmpl-4",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call-trunc",
                  type: "function",
                  function: { name: "query_catalog", arguments: '{"query":"SZA' },
                },
              ],
            },
            finish_reason: "length",
          },
        ],
      },
      "[DONE]",
    ]);

    const truncatedClient = makeClient(
      vi.fn().mockResolvedValue(
        new Response(truncatedBody, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      ) as unknown as typeof fetch,
    );

    const truncatedChunks = [];
    for await (const chunk of truncatedClient.streamChatTurn([
      { role: "user", content: "SZA" },
    ])) {
      truncatedChunks.push(chunk);
    }

    expect(truncatedChunks).toEqual([
      {
        type: "tool_calls",
        toolCalls: [
          {
            id: "call-trunc",
            function: { name: "query_catalog", arguments: {} },
            parseError: expect.stringContaining("truncados"),
          },
        ],
      },
    ]);
  });

  it("forwards toolChoice='none' and suppresses tool calls on synthesis rounds", async () => {
    const body = makeSseStream([
      {
        id: "chatcmpl-5",
        object: "chat.completion.chunk",
        created: 1,
        model: "qwen2.5:7b",
        choices: [
          {
            index: 0,
            delta: {
              content: "Resposta final",
              tool_calls: [
                {
                  index: 0,
                  id: "call-ignored",
                  type: "function",
                  function: { name: "query_catalog", arguments: "{}" },
                },
              ],
            },
            finish_reason: "stop",
          },
        ],
      },
      "[DONE]",
    ]);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch);

    const chunks = [];
    for await (const chunk of client.streamChatTurn(
      [{ role: "user", content: "Resuma" }],
      {
        toolChoice: "none",
        tools: [
          {
            type: "function",
            function: {
              name: "query_catalog",
              description: "Consulta catálogo",
              parameters: { type: "object", properties: {} },
            },
          },
        ],
      },
    )) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([{ type: "delta", content: "Resposta final" }]);
    const sentBody = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body),
    ) as Record<string, unknown>;
    expect(sentBody.tool_choice).toBe("none");
  });

  it("throws AiProviderError with TIMEOUT when request exceeds chat.timeoutMs", async () => {
    const fetchMock = vi.fn().mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(
              init.signal?.reason ??
                new DOMException("Aborted", "AbortError"),
            );
          });
        }),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch, {
      chat: { timeoutMs: 30 },
    });

    const consume = async () => {
      for await (const _chunk of client.streamChatTurn([
        { role: "user", content: "Oi" },
      ])) {
        // noop
      }
    };

    await expect(consume()).rejects.toMatchObject({
      name: "AiProviderError",
      code: "TIMEOUT",
    });
  });

  it("routes /chat/completions and /embeddings to separate endpoints and API keys when configured", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/embeddings")) {
        return new Response(
          JSON.stringify({
            object: "list",
            data: [{ object: "embedding", index: 0, embedding: [0.3, 0.7] }],
            model: "nomic-embed-text",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        makeSseStream([
          {
            id: "chatcmpl-ds",
            object: "chat.completion.chunk",
            created: 1,
            model: "deepseek-chat",
            choices: [
              { index: 0, delta: { content: "Oi!" }, finish_reason: "stop" },
            ],
          },
          "[DONE]",
        ]),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    });

    const client = makeClient(fetchMock as unknown as typeof fetch, {
      chat: {
        baseUrl: "https://api.deepseek.com",
        apiKey: "ds-secret",
        model: "deepseek-chat",
      },
      embed: {
        baseUrl: "http://localhost:11434/v1",
        apiKey: "ollama",
        model: "nomic-embed-text",
      },
    });

    const deltas: string[] = [];
    for await (const chunk of client.streamChatTurn([
      { role: "user", content: "Oi" },
    ])) {
      if (chunk.type === "delta") deltas.push(chunk.content);
    }
    const vectors = await client.embed(["frete"]);

    expect(deltas.join("")).toBe("Oi!");
    expect(vectors).toEqual([[0.3, 0.7]]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.deepseek.com/chat/completions",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://localhost:11434/v1/embeddings",
    );
  });

  it("requests stream_options.include_usage and yields a usage chunk when provided", async () => {
    const body = makeSseStream([
      {
        id: "chatcmpl-usage",
        object: "chat.completion.chunk",
        created: 1,
        model: "deepseek-chat",
        choices: [
          { index: 0, delta: { content: "Olá!" }, finish_reason: "stop" },
        ],
      },
      {
        id: "chatcmpl-usage",
        object: "chat.completion.chunk",
        created: 1,
        model: "deepseek-chat",
        choices: [],
        usage: { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 },
      },
      "[DONE]",
    ]);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const client = makeClient(fetchMock as unknown as typeof fetch, {
      chat: {
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "ds-key",
        model: "deepseek-chat",
      },
    });

    const chunks = [];
    for await (const chunk of client.streamChatTurn([
      { role: "user", content: "Oi" },
    ])) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([
      { type: "delta", content: "Olá!" },
      {
        type: "usage",
        usage: { promptTokens: 120, completionTokens: 18, totalTokens: 138 },
      },
    ]);

    const sentBody = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body),
    ) as Record<string, unknown>;
    expect(sentBody.stream_options).toEqual({ include_usage: true });
  });
});
