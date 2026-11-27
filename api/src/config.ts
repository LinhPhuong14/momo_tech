import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().default(8080),
  DATA_SOURCE: z.enum(['memory', 'postgres']).default('memory'),
  DATABASE_URL: z.string().optional(),
  LLM_PROVIDER: z.enum(['mock', 'openai', 'anthropic']).default('mock'),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  LLM_MODEL_FAST: z.string().default('gpt-4o-mini'),
  LLM_MODEL_SMART: z.string().default('gpt-4o'),
  LLM_TIMEOUT_MS: z.coerce.number().default(8000),
  /** true nếu model không nhận tham số temperature (một số model reasoning). */
  LLM_OMIT_TEMPERATURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  JWT_SECRET: z.string().min(16).default('dev-secret-dev-secret-dev-secret'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DEMO_MODE: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = EnvSchema.parse(env);
  if (cfg.DATA_SOURCE === 'postgres' && !cfg.DATABASE_URL) {
    throw new Error('DATA_SOURCE=postgres cần DATABASE_URL');
  }
  if (cfg.LLM_PROVIDER === 'openai' && !cfg.OPENAI_API_KEY) {
    throw new Error('LLM_PROVIDER=openai cần OPENAI_API_KEY');
  }
  if (cfg.LLM_PROVIDER === 'anthropic' && !cfg.ANTHROPIC_API_KEY) {
    throw new Error('LLM_PROVIDER=anthropic cần ANTHROPIC_API_KEY');
  }
  return cfg;
}
