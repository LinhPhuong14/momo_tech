import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type pino from 'pino';
import { TTS_MAX_CHARS, type TtsService } from '../external/tts';
import { HttpError } from '../middleware/auth';

/** POST /api/tts {text} → audio/mpeg. Chưa cấu hình TTS_PROVIDER thì 501, web lui về giọng của trình duyệt. */
export function ttsRouter(tts: TtsService | null, auth: RequestHandler, log?: pino.Logger): Router {
  const r = Router();
  const limiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' || process.env.VITEST === 'true',
    message: { error: { code: 'rate_limited', message: 'Đọc hơi nhiều lần, thử lại sau ít phút nhé.' } },
  });

  r.post('/tts', auth, limiter, async (req, res) => {
    if (!tts) throw new HttpError(501, 'tts_disabled', 'Máy chủ chưa bật giọng đọc.');
    const b = z.object({ text: z.string().trim().min(1).max(TTS_MAX_CHARS * 2) }).parse(req.body);
    try {
      const out = await tts.synthesize(b.text);
      res.set({ 'content-type': out.mime, 'cache-control': 'private, max-age=3600', 'content-length': String(out.audio.length) });
      res.end(out.audio);
    } catch (err) {
      log?.warn({ err: (err as Error).message, provider: tts.provider }, 'tts failed');
      throw new HttpError(502, 'tts_failed', 'Chưa đọc được, thử lại sau nhé.');
    }
  });

  return r;
}
