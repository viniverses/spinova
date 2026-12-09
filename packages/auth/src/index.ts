import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { expo } from "@better-auth/expo";
import { env } from "@spinova/env/server";
import { openAPI } from "better-auth/plugins";
import { db } from "@spinova/database";
import { authI18n } from "./i18n.ts";

const devTrustedOrigins =
  env.NODE_ENV !== "production"
    ? [
        "http://localhost:*",
        "exp://",
        "exp://**",
        "exp://192.168.*.*:*/**",
      ]
    : [];

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  plugins: [openAPI(), expo(), authI18n],
  emailAndPassword: {
    enabled: true,
  },
  database: drizzleAdapter(db, {
    provider: "pg",
  }),
  advanced: {
    defaultCookieAttributes: {
      sameSite: "none",
      secure: true,
    },
  },
  trustedOrigins: [
    "spinova-app://",
    "https://spinova-api-v2.vercel.app",
    ...devTrustedOrigins,
  ],
});
