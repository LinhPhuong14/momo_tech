import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { LlmGateway } from '../src/llm/gateway';
import type { LlmProvider, LlmRequest } from '../src/llm/types';

const req: LlmRequest = { tag: 't', tier: 'fast', system: 's', messages: [{ role: 'user', content: 'hi' }], mock: () => 'mock' };

/** Provider giả: đếm số lần gọi, trả text hoặc ném lỗi theo hàng đợi kịch bản. */
function fakeProvider(name: string, script: (string | Error)[]) {
  const calls: string[] = [];
  const provider: LlmProvider = {
    name,
    async complete(model) {
      calls.push(model);
      const next = script.length > 1 ? script.shift()! : script[0]!;
      if (next instanceof Error) throw next;
      return { text: next, inputTokens: 1, outputTokens: 1 };
    },
  };
  return { provider, calls };
}

function gatewayWith(primary: LlmProvider, fallback: LlmProvider | null, clock: { t: number }, cooldownMs = 60_000) {
  const g = new LlmGateway(
    {
      LLM_PROVIDER: 'vllm',
      LLM_FALLBACK: fallback ? 'openai' : 'none',
      LLM_FALLBACK_COOLDOWN_MS: cooldownMs,
      VLLM_BASE_URL: 'http://127.0.0.1:1/v1',
      OPENAI_API_KEY: 'sk-test',
      LLM_MODEL_FAST: 'gpt-fast',
      LLM_MODEL_SMART: 'gpt-smart',
      VLLM_MODEL_FAST: 'momo-llm',
      VLLM_MODEL_SMART: 'momo-llm',
      LLM_TIMEOUT_MS: 1000,
    },
    undefined,
    () => clock.t,
  );
  // Thay provider mạng thật bằng provider giả, giữ nguyên model đã cấu hình.
  const routes = g as unknown as { primary: { provider: LlmProvider }; fallback: { provider: LlmProvider } | null };
  routes.primary.provider = primary;
  if (routes.fallback && fallback) routes.fallback.provider = fallback;
  return g;
}

describe('LlmGateway fallback (vllm → openai)', () => {
  it('provider chính chạy tốt → không gọi dự phòng', async () => {
    const p = fakeProvider('vllm', ['từ vllm']);
    const f = fakeProvider('openai', ['từ openai']);
    const g = gatewayWith(p.provider, f.provider, { t: 0 });
    const r = await g.complete(req);
    expect(r).toMatchObject({ text: 'từ vllm', provider: 'vllm', model: 'momo-llm' });
    expect(f.calls).toHaveLength(0);
    expect(g.usage).toMatchObject({ calls: 1, failures: 0, fallbacks: 0 });
    expect(g.providerName).toBe('vllm+openai');
  });

  it('provider chính lỗi → trả kết quả dự phòng với model của dự phòng', async () => {
    const p = fakeProvider('vllm', [new Error('connect ECONNREFUSED')]);
    const f = fakeProvider('openai', ['từ openai']);
    const g = gatewayWith(p.provider, f.provider, { t: 0 });
    const r = await g.complete(req);
    expect(r).toMatchObject({ text: 'từ openai', provider: 'openai', model: 'gpt-fast' });
    expect(g.usage).toMatchObject({ calls: 1, failures: 0, fallbacks: 1 });
  });

  it('trong cooldown thì bỏ qua provider chính, hết cooldown thì thử lại', async () => {
    const clock = { t: 0 };
    const p = fakeProvider('vllm', [new Error('timeout'), 'vllm hồi phục']);
    const f = fakeProvider('openai', ['từ openai']);
    const g = gatewayWith(p.provider, f.provider, clock, 60_000);

    await g.complete(req); // lỗi → chuyển dự phòng, bật cooldown
    clock.t = 59_999;
    expect((await g.complete(req)).provider).toBe('openai');
    expect(p.calls).toHaveLength(1); // không đụng vllm trong cooldown

    clock.t = 60_000;
    expect((await g.complete(req)).text).toBe('vllm hồi phục');
    expect(p.calls).toHaveLength(2);
    expect(g.usage.fallbacks).toBe(2);
  });

  it('cả hai cùng lỗi → ném LlmError để tầng trên dùng heuristic/câu mẫu', async () => {
    const p = fakeProvider('vllm', [new Error('boom')]);
    const f = fakeProvider('openai', [Object.assign(new Error('rate'), { status: 429 })]);
    const g = gatewayWith(p.provider, f.provider, { t: 0 });
    await expect(g.complete(req)).rejects.toMatchObject({ code: 'rate_limited' });
    expect(g.usage).toMatchObject({ failures: 1, fallbacks: 1 });
  });

  it('không cấu hình dự phòng → lỗi provider chính ném ra ngay', async () => {
    const p = fakeProvider('vllm', [new Error('boom')]);
    const g = gatewayWith(p.provider, null, { t: 0 });
    await expect(g.complete(req)).rejects.toMatchObject({ code: 'provider_error' });
    expect(g.usage).toMatchObject({ failures: 1, fallbacks: 0 });
    expect(g.providerName).toBe('vllm');
  });
});

describe('loadConfig: LLM_FALLBACK', () => {
  const base = { LLM_PROVIDER: 'vllm', VLLM_BASE_URL: 'http://localhost:8000/v1' };
  it('vllm thiếu VLLM_BASE_URL → lỗi', () => {
    expect(() => loadConfig({ LLM_PROVIDER: 'vllm' })).toThrow(/VLLM_BASE_URL/);
  });
  it('dự phòng openai thiếu key → lỗi', () => {
    expect(() => loadConfig({ ...base, LLM_FALLBACK: 'openai' })).toThrow(/LLM_FALLBACK=openai cần OPENAI_API_KEY/);
  });
  it('dự phòng trùng provider chính hoặc chính là mock → lỗi', () => {
    expect(() => loadConfig({ LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'k', LLM_FALLBACK: 'openai' })).toThrow();
    expect(() => loadConfig({ LLM_FALLBACK: 'openai', OPENAI_API_KEY: 'k' })).toThrow();
  });
  it('cấu hình hợp lệ', () => {
    const cfg = loadConfig({ ...base, LLM_FALLBACK: 'openai', OPENAI_API_KEY: 'k' });
    expect(cfg).toMatchObject({ LLM_FALLBACK: 'openai', VLLM_TIMEOUT_MS: 3000, LLM_FALLBACK_COOLDOWN_MS: 60_000 });
  });
});
