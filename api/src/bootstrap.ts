import pino from 'pino';
import { createApp, REDACT } from './app';
import { loadConfig } from './config';
import { MemoryRepo } from './data/memoryRepo';
import { PgRepo } from './db/pgRepo';

/** Dựng app từ biến môi trường; dùng chung cho server thường (src/index.ts) và Vercel (server.ts). */
export function bootstrap() {
  const cfg = loadConfig();
  const log = pino({ level: process.env.LOG_LEVEL ?? 'info', redact: REDACT });
  const repo = cfg.DATA_SOURCE === 'postgres' ? new PgRepo(cfg.DATABASE_URL!) : new MemoryRepo();
  const { app, deps } = createApp({ cfg, repo, logger: log });
  return { cfg, log, app, deps };
}
