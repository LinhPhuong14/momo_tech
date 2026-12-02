import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import pino from 'pino';
import { ZodError } from 'zod';
import { friendlyIssue, friendlyMessage } from './lib/zodMessage';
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
  const store = repo ?? new MemoryRepo();
  const deps = {
    cfg,
    repo: store,
    llm: llm ?? new LlmGateway(cfg, log),
    // Phiên chat lưu cùng chỗ với dữ liệu (Postgres trên bản thật), không chỉ trong RAM của instance.
    sessions: new SessionStore(store),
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
  // Ghi dữ liệu phải gửi JSON (trừ route ảnh và nhập CSV có parser riêng): sai kiểu → 415 thay vì lỗi lạ phía sau (QC 30/11)
  const OWN_PARSER = new Set([...IMAGE_ROUTES, '/api/transactions/import']);
  app.use((req, _res, next) => {
    const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined;
    if (!['POST', 'PUT', 'PATCH'].includes(req.method) || !hasBody || OWN_PARSER.has(req.path) || req.is('application/json')) return next();
    next(new HttpError(415, 'unsupported_media_type', 'Dữ liệu phải gửi dạng JSON (Content-Type: application/json).'));
  });
  app.use(pinoHttp({ logger: log, autoLogging: { ignore: (req) => req.url === '/api/health' } }));

  // Dữ liệu cá nhân không được lưu ở bộ nhớ đệm chung (QC bắt bẻ: Vercel mặc định "public, max-age=0"). Route nào cần
  // cache riêng (giọng đọc) tự đặt lại.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  app.use('/api', buildRouter(deps));

  app.use((_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Không tìm thấy' } }));
  // Express 5 tự chuyển lỗi async vào đây.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const i of err.issues) fields[i.path.join('.') || '_'] ??= friendlyIssue(i);
      return res.status(400).json({ error: { code: 'invalid_input', message: friendlyMessage(err), fields } });
    }
    // Lỗi của body-parser: quá lớn, JSON hỏng, bảng mã lạ → 4xx rõ ràng thay vì 500
    const parser = err as { type?: string; status?: number };
    if (parser?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'payload_too_large', message: 'Dữ liệu gửi lên quá lớn. Với file CSV, tách thành nhiều file nhỏ hơn rồi nhập lần lượt.' } });
    if (parser?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json', message: 'Dữ liệu JSON không đọc được.' } });
    if (parser?.type === 'charset.unsupported' || parser?.type === 'encoding.unsupported') {
      return res.status(415).json({ error: { code: 'unsupported_media_type', message: 'Bảng mã của dữ liệu không được hỗ trợ, dùng UTF-8.' } });
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) } });
    log.error({ err }, 'unhandled');
    res.status(500).json({ error: { code: 'internal', message: 'Lỗi hệ thống, thử lại sau.' } });
  });

  return { app, deps };
}
