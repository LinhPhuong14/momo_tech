import pino from 'pino';
import { createApp, REDACT } from './app';
import { loadConfig } from './config';
import { MemoryRepo } from './data/memoryRepo';
import { PgRepo } from './db/pgRepo';

const cfg = loadConfig();
const log = pino({ level: process.env.LOG_LEVEL ?? 'info', redact: REDACT });
const repo = cfg.DATA_SOURCE === 'postgres' ? new PgRepo(cfg.DATABASE_URL!) : new MemoryRepo();
const { app, deps } = createApp({ cfg, repo, logger: log });

app.listen(cfg.PORT, () => {
  log.info(
    { port: cfg.PORT, dataSource: cfg.DATA_SOURCE, llm: deps.llm.providerName, models: [deps.llm.modelFor('fast'), deps.llm.modelFor('smart')] },
    'api ready',
  );
});
