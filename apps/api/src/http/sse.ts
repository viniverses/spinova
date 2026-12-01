import { DomainError } from "../shared/errors/domain.ts";

export interface SseEvent {
  type: string;
  [key: string]: unknown;
}

const formatSseEvent = ({ type, ...payload }: SseEvent): string =>
  `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;

const SSE_HEARTBEAT_INTERVAL_MS = 15_000;

export const createSseResponse = (
  produce: (signal: AbortSignal) => AsyncIterable<SseEvent>,
  requestSignal: AbortSignal,
  fallbackErrorMessage = "Não foi possível concluir a resposta agora.",
): Response => {
  const encoder = new TextEncoder();
  const heartbeatChunk = encoder.encode(": ping\n\n");
  const streamAbort = new AbortController();
  const onRequestAbort = () => streamAbort.abort();

  if (requestSignal.aborted) {
    streamAbort.abort();
  } else {
    requestSignal.addEventListener("abort", onRequestAbort, { once: true });
  }

  let closed = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;

  const stopHeartbeat = () => {
    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueue = (chunk: Uint8Array) => {
        if (closed || streamAbort.signal.aborted) return;
        try {
          controller.enqueue(chunk);
        } catch {
          closed = true;
          stopHeartbeat();
          streamAbort.abort();
        }
      };

      const send = (event: SseEvent) => {
        enqueue(encoder.encode(formatSseEvent(event)));
      };

      heartbeatTimer = setInterval(() => {
        enqueue(heartbeatChunk);
      }, SSE_HEARTBEAT_INTERVAL_MS);
      heartbeatTimer.unref?.();

      try {
        for await (const event of produce(streamAbort.signal)) {
          send(event);
        }
      } catch (error) {
        if (!streamAbort.signal.aborted) {
          if (error instanceof DomainError) {
            send({ type: "error", code: error.code, message: error.message });
          } else {
            console.error("SSE stream failed", error);
            send({
              type: "error",
              code: "INTERNAL_SERVER_ERROR",
              message: fallbackErrorMessage,
            });
          }
        }
      } finally {
        stopHeartbeat();
        requestSignal.removeEventListener("abort", onRequestAbort);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // Stream already closed by consumer
          }
        }
      }
    },
    cancel() {
      closed = true;
      stopHeartbeat();
      requestSignal.removeEventListener("abort", onRequestAbort);
      streamAbort.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
};
