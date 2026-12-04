import { describe, expect, it, vi } from "vitest";

import { AiProviderError, OllamaClient } from "./ollama-client.ts";

describe("OllamaClient", () => {
  it("calls /api/embed and returns embedding vectors", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ embeddings: [[0.5, -0.25, 0.75]] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434/",
      model: "llama3.2",
      embedModel: "nomic-embed-text",
      timeoutMs: 5000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const vectors = await client.embed(["vinil 180g"]);
    expect(vectors).toEqual([[0.5, -0.25, 0.75]]);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:11434/api/embed",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("streams NDJSON chunks from /api/chat", async () => {
    const encoder = new TextEncoder();
    const ndjson = [
      JSON.stringify({
        message: { role: "assistant", content: "Oi, " },
        done: false,
      }),
      JSON.stringify({
        message: { role: "assistant", content: "colecionador!" },
        done: false,
      }),
      JSON.stringify({
        message: { role: "assistant", content: "" },
        done: true,
      }),
    ].join("\n");

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(ndjson.slice(0, 30)));
        controller.enqueue(encoder.encode(ndjson.slice(30)));
        controller.close();
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(body, { status: 200 }));

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "llama3.2",
      embedModel: "nomic-embed-text",
      timeoutMs: 5000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const chunks: string[] = [];
    for await (const chunk of client.streamChat([
      { role: "user", content: "Olá" },
    ])) {
      chunks.push(chunk);
    }

    expect(chunks.join("")).toBe("Oi, colecionador!");
  });

  it("throws AiProviderError when Ollama returns HTTP error", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("model not found", { status: 404 }));

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "llama3.2",
      embedModel: "nomic-embed-text",
      timeoutMs: 5000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(client.embed(["teste"])).rejects.toBeInstanceOf(
      AiProviderError,
    );
  });

  it("throws AiProviderError on malformed NDJSON mid-stream", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("{broken-json\n"));
        controller.close();
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(body, { status: 200 }));

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "llama3.2",
      embedModel: "nomic-embed-text",
      timeoutMs: 5000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const consume = async () => {
      for await (const _chunk of client.streamChat([
        { role: "user", content: "Oi" },
      ])) {
        // noop
      }
    };

    await expect(consume()).rejects.toBeInstanceOf(AiProviderError);
  });

  it("keeps streaming active beyond timeoutMs when chunks keep arriving", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ message: { content: "Parte 1 " }, done: false })}\n`,
          ),
        );
        await new Promise((resolve) => setTimeout(resolve, 35));
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ message: { content: "Parte 2" }, done: true })}\n`,
          ),
        );
        controller.close();
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(body, { status: 200 }));

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "llama3.2",
      embedModel: "nomic-embed-text",
      timeoutMs: 50,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const chunks: string[] = [];
    for await (const chunk of client.streamChat([
      { role: "user", content: "Oi" },
    ])) {
      chunks.push(chunk);
    }

    expect(chunks.join("")).toBe("Parte 1 Parte 2");
  });

  it("throws AiProviderError with TIMEOUT code when stream stalls past timeoutMs", async () => {
    const fetchMock = vi.fn().mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "qwen2.5:7b",
      embedModel: "nomic-embed-text",
      timeoutMs: 30,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const consume = async () => {
      for await (const _chunk of client.streamChat([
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

  it("throws AiProviderError with UNAVAILABLE code when stream ends without done: true", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ message: { content: "Resposta cortada" }, done: false })}\n`,
          ),
        );
        controller.close();
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(body, { status: 200 }));

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "qwen2.5:7b",
      embedModel: "nomic-embed-text",
      timeoutMs: 5000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const consume = async () => {
      for await (const _chunk of client.streamChat([
        { role: "user", content: "Oi" },
      ])) {
        // noop
      }
    };

    await expect(consume()).rejects.toMatchObject({
      name: "AiProviderError",
      code: "UNAVAILABLE",
    });
  });

  it("throws INVALID_RESPONSE when /api/embed returns mismatched vector count", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ embeddings: [[0.1, 0.2]] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "qwen2.5:7b",
      embedModel: "nomic-embed-text",
      timeoutMs: 5000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(client.embed(["a", "b"])).rejects.toMatchObject({
      name: "AiProviderError",
      code: "INVALID_RESPONSE",
    });
  });

  it("throws TIMEOUT when /api/embed times out while reading JSON body", async () => {
    const fakeResponse = {
      ok: true,
      status: 200,
      json: vi
        .fn()
        .mockRejectedValue(new DOMException("Timed out", "TimeoutError")),
    };
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse);

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "qwen2.5:7b",
      embedModel: "nomic-embed-text",
      timeoutMs: 50,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(client.embed(["teste"])).rejects.toMatchObject({
      name: "AiProviderError",
      code: "TIMEOUT",
    });
  });

  it("uses embedTimeoutMs independently of timeoutMs for /api/embed", async () => {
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

    const client = new OllamaClient({
      baseUrl: "http://localhost:11434",
      model: "qwen2.5:7b",
      embedModel: "nomic-embed-text",
      timeoutMs: 5000,
      embedTimeoutMs: 30,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(client.embed(["teste"])).rejects.toMatchObject({
      name: "AiProviderError",
      code: "TIMEOUT",
    });
  });
});
