import { createHash } from 'node:crypto';
import { speakableVI } from '@app/shared';
import type { Config } from '../config';
import { ExternalError, fetchWithTimeout } from './http';

/**
 * Đọc câu trả lời bằng giọng tiếng Việt tự nhiên (text-to-speech) ở máy chủ, cho máy không có giọng vi-VN cài sẵn.
 * Nhà cung cấp:
 * - google: Cloud Text-to-Speech, giọng vi-VN (mặc định vi-VN-Neural2-A), cần TTS_API_KEY;
 * - openai: /v1/audio/speech (mặc định gpt-4o-mini-tts, giọng "nova"), dùng OPENAI_API_KEY.
 * Chỉ gửi câu trả lời của trợ lý (đã đổi số thành chữ), không gửi tên hay email người dùng. Cache theo nội dung trong
 * bộ nhớ để đọc lại không tốn thêm lượt gọi.
 */
export const TTS_MAX_CHARS = 800;
const CACHE_MAX = 200;
const TIMEOUT_MS = 8000;

export interface TtsAudio {
  audio: Buffer;
  mime: string;
}
export interface TtsService {
  readonly provider: 'google' | 'openai';
  synthesize(text: string): Promise<TtsAudio>;
}

type TtsCfg = Pick<Config, 'TTS_PROVIDER' | 'TTS_API_KEY' | 'TTS_VOICE' | 'TTS_MODEL' | 'OPENAI_API_KEY'>;

export function buildTts(cfg: TtsCfg, fetchImpl: typeof fetch = fetch): TtsService | null {
  if (cfg.TTS_PROVIDER === 'google' && cfg.TTS_API_KEY) return new CachedTts('google', googleTts(cfg.TTS_API_KEY, cfg.TTS_VOICE ?? 'vi-VN-Neural2-A', fetchImpl));
  const key = cfg.TTS_API_KEY ?? cfg.OPENAI_API_KEY;
  if (cfg.TTS_PROVIDER === 'openai' && key) return new CachedTts('openai', openaiTts(key, cfg.TTS_MODEL ?? 'gpt-4o-mini-tts', cfg.TTS_VOICE ?? 'nova', fetchImpl));
  return null;
}

type Synth = (text: string) => Promise<TtsAudio>;

class CachedTts implements TtsService {
  private cache = new Map<string, TtsAudio>();
  constructor(
    readonly provider: 'google' | 'openai',
    private synth: Synth,
  ) {}

  async synthesize(text: string): Promise<TtsAudio> {
    const spoken = speakableVI(text).slice(0, TTS_MAX_CHARS);
    const k = createHash('sha256').update(spoken).digest('hex');
    const hit = this.cache.get(k);
    if (hit) {
      this.cache.delete(k);
      this.cache.set(k, hit); // LRU: dời lên cuối
      return hit;
    }
    const out = await this.synth(spoken);
    this.cache.set(k, out);
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    return out;
  }
}

function googleTts(apiKey: string, voice: string, fetchImpl: typeof fetch): Synth {
  return async (text) => {
    const res = await fetchWithTimeout(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode: 'vi-VN', name: voice },
          audioConfig: { audioEncoding: 'MP3', speakingRate: 1.05 },
        }),
      },
      TIMEOUT_MS,
      fetchImpl,
    );
    if (!res.ok) throw new ExternalError('tts', `google ${res.status}`);
    const body = (await res.json()) as { audioContent?: string };
    if (!body.audioContent) throw new ExternalError('tts', 'google: thiếu audioContent');
    return { audio: Buffer.from(body.audioContent, 'base64'), mime: 'audio/mpeg' };
  };
}

function openaiTts(apiKey: string, model: string, voice: string, fetchImpl: typeof fetch): Synth {
  return async (text) => {
    const res = await fetchWithTimeout(
      'https://api.openai.com/v1/audio/speech',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          voice,
          input: text,
          response_format: 'mp3',
          // Chỉ model gpt-4o-mini-tts nhận "instructions"; model tts-1 bỏ qua.
          ...(model.startsWith('gpt-') ? { instructions: 'Đọc bằng tiếng Việt, giọng nữ trẻ, thân thiện, tự nhiên, tốc độ vừa phải.' } : {}),
        }),
      },
      TIMEOUT_MS,
      fetchImpl,
    );
    if (!res.ok) throw new ExternalError('tts', `openai ${res.status}`);
    return { audio: Buffer.from(await res.arrayBuffer()), mime: 'audio/mpeg' };
  };
}
