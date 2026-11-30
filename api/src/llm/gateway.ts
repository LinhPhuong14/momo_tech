import type { Logger } from 'pino';
import type { Config } from '../config';
import { AnthropicProvider } from './providers/anthropic';
import { OpenAIProvider } from './providers/openai';
import { LlmError, type LlmProvider, type LlmRequest, type LlmResult, type LlmTier } from './types';

type GatewayConfig = Pick<
  Config,
  'LLM_PROVIDER' | 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY' | 'LLM_MODEL_FAST' | 'LLM_MODEL_SMART' | 'LLM_TIMEOUT_MS'
> &
  Partial<
    Pick<
      Config,
      | 'LLM_OMIT_TEMPERATURE'
      | 'LLM_FALLBACK'
      | 'LLM_FALLBACK_COOLDOWN_MS'
      | 'VLLM_BASE_URL'
      | 'VLLM_API_KEY'
      | 'VLLM_MODEL_FAST'
      | 'VLLM_MODEL_SMART'
      | 'VLLM_TIMEOUT_MS'
    >
  >;

interface Route {
  provider: LlmProvider;
  models: Record<LlmTier, string>;
}

/**
 * Cổng duy nhất để gọi LLM. Service không import SDK trực tiếp.
 * - mock: trả req.mock(), không gọi mạng (test/CI/offline demo).
 * - LLM_FALLBACK: provider chính lỗi/timeout → gọi provider dự phòng ngay trong cùng request.
 *   Sau lỗi, provider chính bị bỏ qua LLM_FALLBACK_COOLDOWN_MS để không request nào phải chờ timeout lại.
 * - timeout + retry nằm trong SDK; ở đây chuẩn hóa lỗi + log latency/token.
 */
export class LlmGateway {
  private primary: Route | null;
  private fallback: Route | null;
  private primaryDownUntil = 0;
  /** Đếm token để theo dõi chi phí (xem GET /api/health). fallbacks = số lần phải dùng provider dự phòng. */
  readonly usage = { calls: 0, failures: 0, fallbacks: 0, inputTokens: 0, outputTokens: 0 };

  constructor(
    private cfg: GatewayConfig,
    private log?: Logger,
    private now: () => number = Date.now,
  ) {
    const fallbackKind = cfg.LLM_FALLBACK ?? 'none';
    this.primary = buildRoute(cfg, cfg.LLM_PROVIDER, fallbackKind !== 'none');
    this.fallback = this.primary && fallbackKind !== 'none' ? buildRoute(cfg, fallbackKind, false) : null;
  }

  get providerName(): string {
    if (!this.primary) return 'mock';
    return this.fallback ? `${this.primary.provider.name}+${this.fallback.provider.name}` : this.primary.provider.name;
  }

  /** Model của provider chính theo tier (để log/eval); mock → 'mock'. */
  modelFor(tier: LlmTier): string {
    return this.primary?.models[tier] ?? 'mock';
  }

  async complete(req: LlmRequest): Promise<LlmResult> {
    this.usage.calls++;
    if (!this.primary) {
      return { text: req.mock(), provider: 'mock', model: 'mock', latencyMs: 0, inputTokens: null, outputTokens: null };
    }
    const skipPrimary = this.fallback !== null && this.now() < this.primaryDownUntil;
    if (!skipPrimary) {
      try {
        return await this.call(this.primary, req);
      } catch (err) {
        if (!this.fallback) {
          this.usage.failures++;
          throw err;
        }
        this.primaryDownUntil = this.now() + (this.cfg.LLM_FALLBACK_COOLDOWN_MS ?? 60_000);
        this.log?.warn(
          { llm: { tag: req.tag, from: this.primary.provider.name, to: this.fallback.provider.name } },
          'llm fallback',
        );
      }
    }
    this.usage.fallbacks++;
    try {
      return await this.call(this.fallback!, req);
    } catch (err) {
      this.usage.failures++;
      throw err;
    }
  }

  /**
   * Như complete nhưng đẩy từng đoạn chữ qua onText khi provider hỗ trợ stream; mock/không hỗ trợ thì gọi onText một lần
   * với cả câu (khi không có tool call). Lỗi provider chính → dự phòng (onText có thể đã nhận một phần, người gọi tự reset).
   */
  async stream(req: LlmRequest, onText: (delta: string) => void): Promise<LlmResult> {
    const emitWhole = (r: LlmResult) => {
      if (!r.toolCalls?.length && r.text) onText(r.text);
      return r;
    };
    this.usage.calls++;
    // Không có provider thật: đi qua complete (test có thể thay complete bằng kịch bản) rồi đẩy cả câu một lần.
    if (!this.primary) return emitWhole(await this.complete(req));
    this.usage.calls++;
    const skipPrimary = this.fallback !== null && this.now() < this.primaryDownUntil;
    if (!skipPrimary) {
      try {
        return await this.call(this.primary, req, onText);
      } catch (err) {
        if (!this.fallback) {
          this.usage.failures++;
          throw err;
        }
        this.primaryDownUntil = this.now() + (this.cfg.LLM_FALLBACK_COOLDOWN_MS ?? 60_000);
      }
    }
    this.usage.fallbacks++;
    try {
      return await this.call(this.fallback!, req, onText);
    } catch (err) {
      this.usage.failures++;
      throw err;
    }
  }

  private async call(route: Route, req: LlmRequest, onText?: (delta: string) => void): Promise<LlmResult> {
    const started = this.now();
    const model = route.models[req.tier];
    const provider = route.provider.name;
    try {
      const out =
        onText && route.provider.stream
          ? await route.provider.stream(model, req, onText)
          : await route.provider.complete(model, req).then((r) => {
              if (onText && !r.toolCalls?.length && r.text) onText(r.text);
              return r;
            });
      const result: LlmResult = { ...out, provider, model, latencyMs: this.now() - started };
      this.usage.inputTokens += out.inputTokens ?? 0;
      this.usage.outputTokens += out.outputTokens ?? 0;
      this.log?.info(
        { llm: { tag: req.tag, provider, model, ms: result.latencyMs, in: out.inputTokens, out: out.outputTokens } },
        'llm call',
      );
      return result;
    } catch (err) {
      const e = toLlmError(err);
      this.log?.warn({ llm: { tag: req.tag, provider, model, ms: this.now() - started, code: e.code } }, e.message);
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

function buildRoute(cfg: GatewayConfig, kind: GatewayConfig['LLM_PROVIDER'], hasFallback: boolean): Route | null {
  const sendTemp = !cfg.LLM_OMIT_TEMPERATURE;
  const cloudModels = { fast: cfg.LLM_MODEL_FAST, smart: cfg.LLM_MODEL_SMART };
  switch (kind) {
    case 'openai':
      return { provider: new OpenAIProvider(cfg.OPENAI_API_KEY!, cfg.LLM_TIMEOUT_MS, sendTemp), models: cloudModels };
    case 'anthropic':
      return { provider: new AnthropicProvider(cfg.ANTHROPIC_API_KEY!, cfg.LLM_TIMEOUT_MS, sendTemp), models: cloudModels };
    case 'vllm':
      return {
        provider: new OpenAIProvider(cfg.VLLM_API_KEY || 'EMPTY', cfg.VLLM_TIMEOUT_MS ?? 3000, sendTemp, {
          name: 'vllm',
          baseURL: cfg.VLLM_BASE_URL,
          // Có dự phòng thì không retry: lỗi là chuyển ngay, đỡ tốn thời gian của request.
          maxRetries: hasFallback ? 0 : 1,
        }),
        models: { fast: cfg.VLLM_MODEL_FAST ?? 'momo-llm', smart: cfg.VLLM_MODEL_SMART ?? 'momo-llm' },
      };
    default:
      return null;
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
