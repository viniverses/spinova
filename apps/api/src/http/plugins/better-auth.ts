import { Elysia } from "elysia";
import { UnauthorizedError } from "../errors/unauthorized.ts";

export interface AuthenticatedUser {
  id: string;
}

export interface AuthenticatedSessionRecord {
  id: string;
  userId: string;
}

export interface AuthenticatedSession {
  user: AuthenticatedUser;
  session: AuthenticatedSessionRecord;
}

export type SessionResolver = (input: {
  headers: Headers;
}) => Promise<AuthenticatedSession | null>;

export const createAuthPlugin = (resolveSession: SessionResolver) =>
  new Elysia({ name: "better-auth" }).macro({
    auth: {
      async resolve({ request: { headers } }) {
        const session = await resolveSession({ headers });

        if (!session) {
          throw new UnauthorizedError({
            message: "Session invalid or expired.",
          });
        }

        return {
          user: session.user,
          session: session.session,
        };
      },
    },
  });

export type AuthPlugin = ReturnType<typeof createAuthPlugin>;
