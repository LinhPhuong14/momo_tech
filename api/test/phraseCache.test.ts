import { describe, expect, it } from 'vitest';
import type { WrappedCard } from '@app/shared';
import { LlmGateway } from '../src/llm/gateway';
import { clearInsightCache, rewriteInsight } from '../src/llm/insight';
import type { LlmRequest } from '../src/llm/types';
import { phraseWrapped } from '../src/llm/wrapped';

// QC 30/11 PERF: insights 1,9s, wrapped 2,3 đến 2,8s vì chờ LLM viết lại câu
function fake(reply: () => Promise<string>, seen: LlmRequest[]) {
  const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 5000 });
  Object.defineProperty(g, 'providerName', { get: () => 'fake' });
  g.complete = async (r: LlmRequest) => {
    seen.push(r);
    return { text: await reply(), provider: 'fake', model: 'f', latencyMs: 1, inputTokens: null, outputTokens: null };
  };
  return g;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CARDS: WrappedCard[] = [{ kind: 'top_category', title: 'Chi nhiều nhất', value: '42%', detail: 'Ăn uống', line: 'Ăn uống chiếm 42% chi tiêu tháng này.', icon: 'utensils' }];

describe('viết lại câu: nhớ lại kết quả, không chờ quá hạn', () => {
  it('wrapped: lần mở thứ hai không gọi LLM', async () => {
    const seen: LlmRequest[] = [];
    const llm = fake(async () => JSON.stringify({ lines: ['Ăn uống chiếm tới 42% chi tiêu tháng qua của bạn.'] }), seen);
    const a = await phraseWrapped(llm, CARDS);
    const b = await phraseWrapped(llm, CARDS);
    expect(b).toEqual(a);
    expect(a[0]!.line).toBe('Ăn uống chiếm tới 42% chi tiêu tháng qua của bạn.');
    expect(seen).toHaveLength(1);
  });

  it('wrapped: quá hạn thì trả câu mẫu ngay, kết quả về muộn được nhớ cho lần sau', async () => {
    const seen: LlmRequest[] = [];
    const llm = fake(async () => (await wait(80), JSON.stringify({ lines: ['Ăn uống chiếm tới 42% chi tiêu tháng qua.'] })), seen);
    const t0 = Date.now();
    expect(await phraseWrapped(llm, CARDS, 20)).toEqual(CARDS);
    expect(Date.now() - t0).toBeLessThan(70);
    await wait(120);
    expect((await phraseWrapped(llm, CARDS, 20))[0]!.line).toBe('Ăn uống chiếm tới 42% chi tiêu tháng qua.');
    expect(seen).toHaveLength(1);
  });

  it('insight: quá hạn trả câu mẫu, kết quả muộn được nhớ', async () => {
    clearInsightCache();
    const seen: LlmRequest[] = [];
    const llm = fake(async () => (await wait(80), 'Còn 6 ngày, bạn chi mỗi ngày tối đa 483.000đ là ổn.'), seen);
    const draft = { kind: 'per_day' as const, fallback: 'Còn 6 ngày tới hết kỳ: chi mỗi ngày không quá 483.000đ là vừa ngân sách.', category: null, action: null };
    const first = await rewriteInsight(llm, 'u|2026-12-01', draft, [483_000], 20);
    expect(first.source).toBe('template');
    await wait(120);
    const second = await rewriteInsight(llm, 'u|2026-12-01', draft, [483_000], 20);
    expect(second).toMatchObject({ source: 'llm', text: 'Còn 6 ngày, bạn chi mỗi ngày tối đa 483.000đ là ổn.' });
    expect(seen).toHaveLength(1);
  });
});
