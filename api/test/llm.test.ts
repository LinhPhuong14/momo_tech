import { describe, expect, it } from 'vitest';
import type { FinanceContext } from '../src/chat/context';
import { allowedAmounts } from '../src/chat/context';
import { answerFinancial, templateAnswer } from '../src/llm/answer';
import { extractJson, LlmGateway } from '../src/llm/gateway';
import { classifyHeuristic, classifyIntent } from '../src/llm/intent';
import { checkNumbers } from '../src/llm/numberGuard';
import type { LlmRequest } from '../src/llm/types';
import { recommend } from '../src/services/recommendation';
import { CALENDAR } from '../src/lib/time';

const ctx: FinanceContext = {
  month: '2026-11',
  today: '2026-11-27',
  daysLeft: 4,
  cycle: CALENDAR,
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  periodDays: 30,
  categories: [
    { key: 'food', label: 'Ăn uống', priority: 2, limit: 2_000_000, spent: 1_680_000, remaining: 320_000, pct: 0.84, perDayLeft: 80_000 },
    { key: 'shopping', label: 'Mua sắm', priority: 1, limit: 1_500_000, spent: 1_400_000, remaining: 100_000, pct: 0.93, perDayLeft: 25_000 },
  ],
  totalLimit: 3_500_000,
  totalSpent: 3_080_000,
  totalRemaining: 420_000,
  top: { key: 'food', label: 'Ăn uống', spent: 1_680_000 },
};

/** Gateway giả: trả đúng chuỗi cho trước, như thể provider thật. */
function fakeLlm(text: string | Error): LlmGateway {
  const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
  Object.defineProperty(g, 'providerName', { get: () => 'fake' });
  g.complete = async (_req: LlmRequest) => {
    if (text instanceof Error) throw text;
    return { text, provider: 'fake', model: 'm', latencyMs: 1, inputTokens: 1, outputTokens: 1 };
  };
  return g;
}

describe('number guard (US-06 rule 9)', () => {
  it('số có trong context → ok', () => {
    expect(checkNumbers('Ăn uống còn lại 320.000đ.', allowedAmounts(ctx)).ok).toBe(true);
  });
  it('làm tròn nhẹ vẫn ok, bịa số thì chặn', () => {
    expect(checkNumbers('Bạn đã chi khoảng 1,68 triệu', allowedAmounts(ctx)).ok).toBe(true);
    expect(checkNumbers('Ăn uống còn 450.000đ', allowedAmounts(ctx))).toMatchObject({ ok: false, unknown: [450_000] });
  });
});

describe('answerFinancial', () => {
  const intent = { intent: 'financial_query' as const, intentType: null, maxBudget: null, categoryHint: 'food' as const, topic: 'category' as const, source: 'llm' as const };

  it('scenario 1: trả đúng số còn lại', () => {
    expect(templateAnswer(ctx, intent)).toContain('320.000đ');
  });
  it('LLM bịa số → thay bằng câu mẫu', async () => {
    const r = await answerFinancial(fakeLlm('Ăn uống còn 999.000đ nhé'), ctx, intent, 'còn bao nhiêu tiền ăn uống', []);
    expect(r.guardBlocked).toBe(true);
    expect(r.reply).toContain('320.000đ');
  });
  it('LLM lỗi/timeout → câu mẫu, không ném lỗi', async () => {
    const r = await answerFinancial(fakeLlm(new Error('timeout')), ctx, intent, 'còn bao nhiêu', []);
    expect(r.reply).toContain('320.000đ');
  });
  it('LLM trả đúng → dùng câu LLM, cắt ≤80 từ', async () => {
    const r = await answerFinancial(fakeLlm('Ăn uống tháng này còn lại 320.000đ, khoảng 80.000đ mỗi ngày.'), ctx, intent, 'x', []);
    expect(r).toMatchObject({ usedLlm: true, guardBlocked: false });
  });
});

describe('intent', () => {
  it('quick reply không gọi LLM', async () => {
    const r = await classifyIntent(fakeLlm(new Error('không được gọi')), 'Gợi ý ăn gì hôm nay?');
    expect(r).toMatchObject({ source: 'quick_reply', intent: 'recommendation_query', intentType: 'food' });
  });
  it('LLM trả JSON sai → heuristic', async () => {
    const r = await classifyIntent(fakeLlm('xin chào'), 'mua rau củ 100k được gì');
    expect(r).toMatchObject({ source: 'heuristic', intent: 'recommendation_query', intentType: 'grocery', maxBudget: 100_000 });
  });
  it('số tiền: regex thắng LLM', async () => {
    const r = await classifyIntent(
      fakeLlm('{"intent":"recommendation_query","intent_type":"food","max_budget":15000,"category_hint":"food"}'),
      'ăn gì với 150k',
    );
    expect(r.maxBudget).toBe(150_000);
  });
  it('heuristic: ngoài phạm vi', () => {
    expect(classifyHeuristic('Hôm nay thời tiết Hà Nội thế nào?').intent).toBe('out_of_scope');
  });
  it('extractJson chịu được ```json fence', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
});

describe('recommend (US-04)', () => {
  it('scenario 1: 3–5 card, price_max ≤ 150k', () => {
    const r = recommend({ intentType: 'food', budget: 150_000 });
    expect(r.cards.length).toBeGreaterThanOrEqual(3);
    expect(r.cards.length).toBeLessThanOrEqual(5);
    expect(r.cards.every((c) => c.price_max <= 150_000)).toBe(true);
  });
  it('scenario 2: grocery 100k → 1 combo ≤ 100k có từng item + link', () => {
    const r = recommend({ intentType: 'grocery', budget: 100_000, text: 'mua rau củ' });
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]?.type).toBe('combo');
    expect(r.cards[0]!.price_max).toBeLessThanOrEqual(100_000);
    expect(r.cards[0]!.combo_items!.every((i) => i.deeplink.startsWith('https://'))).toBe(true);
  });
  it('scenario 5: 5k → không gợi ý + thông báo', () => {
    const r = recommend({ intentType: 'food', budget: 5_000 });
    expect(r.cards).toEqual([]);
    expect(r.message).toContain('chưa đủ');
  });
  it('ưu tiên món khớp từ khóa', () => {
    const r = recommend({ intentType: 'food', budget: 100_000, text: 'muốn ăn phở' });
    expect(r.cards[0]?.name).toContain('Phở');
  });
});
