import type { Elysia } from "elysia";
import { rateLimit, type Options as RateLimitOptions } from "elysia-rate-limit";

export type RateLimitConfig = Partial<RateLimitOptions> & {
  message?: string;
};

export type PublicRateLimitConfig = RateLimitConfig & {
  trustedProxyHeader?: string;
};

const ONE_MINUTE_MS = 60_000;
const DEFAULT_MAX = 60;
const DEFAULT_MESSAGE =
  "Muitas requisições em sequência. Aguarde alguns instantes e tente novamente.";

export const RATE_LIMIT_PRESETS = {
  chat: {
    duration: ONE_MINUTE_MS,
    max: 15,
    message:
      "Muitas mensagens em sequência. Aguarde alguns instantes e tente novamente.",
  },
  chatThreads: {
    duration: ONE_MINUTE_MS,
    max: 60,
  },
  checkout: {
    duration: ONE_MINUTE_MS,
    max: 10,
    message:
      "Muitas tentativas de finalizar pedido em sequência. Aguarde alguns instantes e tente novamente.",
  },
  address: {
    duration: ONE_MINUTE_MS,
    max: 30,
  },
  cart: {
    duration: ONE_MINUTE_MS,
    max: 60,
  },
  wishlist: {
    duration: ONE_MINUTE_MS,
    max: 60,
  },
  orders: {
    duration: ONE_MINUTE_MS,
    max: 60,
  },
  catalog: {
    duration: ONE_MINUTE_MS,
    max: 120,
  },
} as const satisfies Record<string, RateLimitConfig>;

const createTooManyRequestsResponse = (message: string) =>
  new Response(
    JSON.stringify({
      error: {
        code: "TOO_MANY_REQUESTS",
        message,
      },
    }),
    {
      status: 429,
      headers: { "Content-Type": "application/json" },
    },
  );

const getDefaultTrustedProxyHeader = (): string | undefined => {
  const configured = process.env.RATE_LIMIT_IP_HEADER?.trim();
  if (configured) return configured;
  if (process.env.VERCEL) return "x-vercel-forwarded-for";
  return undefined;
};

/**
 * Scoped rate limiter keyed strictly by the authenticated user's ID.
 * Place after `.guard({ auth: true })` so session resolution runs first.
 */
export const userRateLimit = (config: RateLimitConfig = {}): Elysia => {
  const { message = DEFAULT_MESSAGE, skip: userSkip, ...rateLimitOptions } =
    config;

  return rateLimit({
    scoping: "scoped",
    duration: ONE_MINUTE_MS,
    max: DEFAULT_MAX,
    countFailedRequest: true,
    generator: (_request, _server, derived: { user?: { id?: string } }) =>
      derived.user?.id ? `user:${derived.user.id}` : "",
    errorResponse: createTooManyRequestsResponse(message),
    ...rateLimitOptions,
    skip: async (request, key) => {
      if (!key) return true;
      return userSkip ? Boolean(await userSkip(request, key)) : false;
    },
  }) as unknown as Elysia;
};

const getSocketIp = (
  request: Request,
  server: { requestIP?: (req: Request) => { address?: string } | null } | null,
): string | undefined => {
  try {
    return server?.requestIP?.(request)?.address ?? undefined;
  } catch {
    // @elysia/node exposes requestIP() as a throwing stub.
    return undefined;
  }
};

/**
 * Scoped rate limiter for public routes, keyed by a configured trusted proxy
 * header (when explicitly set or on Vercel) or the socket IP when supported by
 * the runtime adapter — never trusting arbitrary `X-Forwarded-For` headers by
 * default.
 */
export const publicRateLimit = (
  config: PublicRateLimitConfig = {},
): Elysia => {
  const {
    message = DEFAULT_MESSAGE,
    trustedProxyHeader = getDefaultTrustedProxyHeader(),
    ...rateLimitOptions
  } = config;

  return rateLimit({
    scoping: "scoped",
    duration: ONE_MINUTE_MS,
    max: DEFAULT_MAX,
    countFailedRequest: true,
    generator: (request, server) => {
      if (trustedProxyHeader) {
        const forwardedIp = request.headers
          .get(trustedProxyHeader)
          ?.split(",")[0]
          ?.trim();
        if (forwardedIp) return `ip:${forwardedIp}`;
      }

      const socketIp = getSocketIp(request, server);
      return socketIp ? `ip:${socketIp}` : "ip:unknown";
    },
    errorResponse: createTooManyRequestsResponse(message),
    ...rateLimitOptions,
  }) as unknown as Elysia;
};
