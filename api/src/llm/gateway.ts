import type { Logger } from 'pino';
import type { Config } from '../config';
import { AnthropicProvider } from './providers/anthropic';
import { OpenAIProvider } from './providers/openai';
import { LlmError, type LlmProvider, type LlmRequest, type LlmResult } from './types';

/**
 * Cổng duy nhất để gọi LLM. Service không import SDK trực tiếp.
 * - mock: trả req.mock(), không gọi mạng (test/CI/offline demo).
 * - timeout + retry nằm trong SDK; ở đây chuẩn hóa lỗi + log latency/token.
 */
export class LlmGateway {
  private provider: LlmProvider | null;
  private models: Record<'fast' | 'smart', string>;
  /** Đếm token để theo dõi chi phí (xem GET /api/health). */
  readonly usage = { calls: 0, failures: 0, inputTokens: 0, outputTokens: 0 };

  constructor(
    private cfg: Pick<
      Config,
      'LLM_PROVIDER' | 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY' | 'LLM_MODEL_FAST' | 'LLM_MODEL_SMART' | 'LLM_TIMEOUT_MS'
    > & { LLM_OMIT_TEMPERATURE?: boolean },
    private log?: Logger,
  ) {
    const sendTemp = !cfg.LLM_OMIT_TEMPERATURE;
    this.provider =
      cfg.LLM_PROVIDER === 'openai'
        ? new OpenAIProvider(cfg.OPENAI_API_KEY!, cfg.LLM_TIMEOUT_MS, sendTemp)
        : cfg.LLM_PROVIDER === 'anthropic'
          ? new AnthropicProvider(cfg.ANTHROPIC_API_KEY!, cfg.LLM_TIMEOUT_MS, sendTemp)
          : null;
    this.models = { fast: cfg.LLM_MODEL_FAST, smart: cfg.LLM_MODEL_SMART };
  }

  get providerName(): string {
    return this.provider?.name ?? 'mock';
  }

  async complete(req: LlmRequest): Promise<LlmResult> {
    const started = Date.now();
    const model = this.provider ? this.models[req.tier] : 'mock';
    this.usage.calls++;
    try {
      const out = this.provider
        ? await this.provider.complete(model, req)
        : { text: req.mock(), inputTokens: null, outputTokens: null };
      const result: LlmResult = { ...out, provider: this.providerName, model, latencyMs: Date.now() - started };
      this.usage.inputTokens += out.inputTokens ?? 0;
      this.usage.outputTokens += out.outputTokens ?? 0;
      this.log?.info(
        { llm: { tag: req.tag, model, ms: result.latencyMs, in: out.inputTokens, out: out.outputTokens } },
        'llm call',
      );
      return result;
    } catch (err) {
      this.usage.failures++;
      const e = toLlmError(err);
      this.log?.warn({ llm: { tag: req.tag, model, ms: Date.now() - started, code: e.code } }, e.message);
      throw e;
    }
  }

  /** Gọi LLM và parse JSON; ném LlmError('bad_output') nếu không parse được. */
  async completeJson<T = unknown>(req: Omit<LlmRequest, 'json'>): Promise<{ data: T; result: LlmResult }> {
    const result = await this.complete({ ...req, json: true });
    const data = extractJson(result.text);
    if (data === undefined) throw new LlmError(`Không parse được JSON (${req.tag})`, 'bad_output');
    return { data: data as T, result };
  }
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    const m = trimmed.match(/\{[\s\S]*\}/);
    if (!m) return undefined;
    try {
      return JSON.parse(m[0]);
    } catch {
      return undefined;
    }
  }
}

function toLlmError(err: unknown): LlmError {
  if (err instanceof LlmError) return err;
  const e = err as { status?: number; name?: string; message?: string };
  if (e?.name?.includes('Timeout') || /timed? ?out/i.test(e?.message ?? '')) {
    return new LlmError('LLM quá thời gian chờ', 'timeout', err);
  }
  if (e?.status === 429) return new LlmError('LLM bị giới hạn tốc độ', 'rate_limited', err);
  return new LlmError(`LLM lỗi: ${e?.message ?? 'unknown'}`, 'provider_error', err);
}
