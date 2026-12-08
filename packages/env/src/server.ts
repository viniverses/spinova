import { z } from "zod";
import { parseEnv } from "./parse-env.ts";

export const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  API_HOSTNAME: z.string().trim().min(1).default("localhost"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3_000),
  API_VERSION: z.string().trim().min(1),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  WEB_APP_URL: z.url().optional(),
  DATABASE_URL: z.url(),
  DEEPSEEK_API_KEY: z.string().trim().min(1).optional(),
  DEEPSEEK_API_URL: z.url().optional(),
  DEEPSEEK_MODEL: z.string().trim().min(1).optional(),
  OPENAI_API_KEY: z.string().trim().min(1).optional(),
  OPENAI_BASE_URL: z.url().optional(),
  OPENAI_MODEL: z.string().trim().min(1).optional(),
  OPENAI_EMBED_MODEL: z.string().trim().min(1).optional(),
  OPENAI_EMBED_DIMENSIONS: z.coerce
    .number()
    .int()
    .min(1)
    .max(8_192)
    .optional(),
  OLLAMA_BASE_URL: z.url().default("http://localhost:11434"),
  OLLAMA_MODEL: z.string().trim().min(1).default("qwen2.5:7b"),
  OLLAMA_EMBED_MODEL: z.string().trim().min(1).default("nomic-embed-text"),
  OLLAMA_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(300_000)
    .default(60_000),
  OLLAMA_EMBED_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(300_000)
    .default(10_000),
});

export const env = parseEnv(serverEnvSchema, process.env);

export type ServerEnv = z.infer<typeof serverEnvSchema>;
