import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import pino from 'pino';
import { ZodError } from 'zod';
import type { Config } from './config';
import { SessionStore } from './chat/session';
import { MemoryRepo } from './data/memoryRepo';
import type { Repo } from './data/types';
import { buildExternal } from './external';
import { buildTts, type TtsService } from './external/tts';
import { LlmGateway } from './llm/gateway';
import { HttpError } from './middleware/auth';
import { buildRouter } from './routes';

/** Không log token/cookie. */
export const REDACT = ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-demo-user"]'];

export interface AppOptions {
  cfg: Config;
  repo?: Repo;
  llm?: LlmGateway;
  logger?: pino.Logger;
  /** Bỏ trống = dựng từ cfg (TTS_PROVIDER); null = tắt. */
  tts?: TtsService | null;
}

export function createApp({ cfg, repo, llm, logger, tts }: AppOptions) {
  const log = logger ?? pino({ level: process.env.VITEST ? 'silent' : 'info', redact: REDACT });
  const deps = {
    cfg,
    repo: repo ?? new MemoryRepo(),
    llm: llm ?? new LlmGateway(cfg, log),
    sessions: new SessionStore(),
    ext: buildExternal(cfg),
    tts: tts === undefined ? buildTts(cfg) : tts,
    log,
  };

  const app = express();
  app.set('trust proxy', 1); // Render/Vercel đứng sau proxy → rate limit theo IP thật
  app.use(helmet());
  app.use(cors({ origin: cfg.CORS_ORIGIN.split(','), credentials: false }));
  const json = express.json({ limit: '100kb' });
  // Ảnh hoá đơn (≤ 4MB) có parser riêng với giới hạn lớn hơn ở route của nó.
  // Hai route nhận ảnh tự đọc body với giới hạn lớn hơn.
  const IMAGE_ROUTES = new Set(['/api/transactions/parse-receipt', '/api/splits/parse-image']);
  app.use((req, res, next) => (IMAGE_ROUTES.has(req.path) ? next() : json(req, res, next)));
  app.use(pinoHttp({ logger: log, autoLogging: { ignore: (req) => req.url === '/api/health' } }));

  app.use('/api', buildRouter(deps));

  app.use((_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Không tìm thấy' } }));
  // Express 5 tự chuyển lỗi async vào đây.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const i of err.issues) fields[i.path.join('.') || '_'] ??= i.message;
      return res.status(400).json({ error: { code: 'invalid_input', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), fields } });
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    log.error({ err }, 'unhandled');
    res.status(500).json({ error: { code: 'internal', message: 'Lỗi hệ thống, thử lại sau.' } });
  });

  return { app, deps };
}
