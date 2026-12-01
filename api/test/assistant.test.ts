import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { CategoryBudgetView } from '@app/shared';
import { runTool, type ToolEnv } from '../src/agent/tools';
import { createApp } from '../src/app';
import { buildFinanceContext } from '../src/chat/context';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import type { BudgetRow, TransactionRow } from '../src/data/types';
import { buildSeed, patternedHistory } from '../src/data/seed';
import { buildCategoryViews } from '../src/services/budget';
import { simulatePeriod } from '../src/services/spendSim';
import { LlmGateway } from '../src/llm/gateway';
import { rewriteInsight, clearInsightCache } from '../src/llm/insight';
import type { LlmRequest } from '../src/llm/types';
import { addDays, CALENDAR, cycleOf, todayVN } from '../src/lib/time';
import { frequencyVsTicket, outliersOf, weekdayBreakdown } from '../src/services/analysis';
import { parseCapture, parseDate, segmentAmount, splitSegments } from '../src/services/capture';
import { categorize, ruleCategory, stripMerchant } from '../src/services/categorize';
import { forecastCategories, paceAlert, periodState, pickInsight, weekJump } from '../src/services/insights';
import { planSavings, proposeBudget } from '../src/services/planning';
import { simulateSpend } from '../src/services/simulate';

const view = (key: string, limit: number | null, spent: number, priority: 1 | 2 | 3 = 2): CategoryBudgetView => ({
  key: key as 'food',
  label: key,
  icon: 'tag',
  priority,
  limit,
  spent,
  remaining: limit === null ? null : limit - spent,
  pct: limit ? spent / limit : null,
  status: 'green',
  hasAlert: false,
});
let n = 0;
const tx = (date: string, category: string, amount: number, merchant: string | null = null, description: string | null = null): TransactionRow => ({
  id: `t${n++}`,
  userId: 'u',
  amount,
  category: category as 'food',
  merchant,
  date,
  description,
  isIncome: false,
});

const CATS = [
  { key: 'food', label: 'Ăn uống' },
  { key: 'transport', label: 'Di chuyển' },
  { key: 'shopping', label: 'Mua sắm' },
  { key: 'entertainment', label: 'Giải trí' },
  { key: 'bills', label: 'Hóa đơn & Tiện ích' },
  { key: 'other', label: 'Khác' },
] as { key: 'food'; label: string }[];

describe('nhịp chi đầu kỳ và mỗi ngày còn chi được', () => {
  it('45% ngân sách sau 5/30 ngày → cảnh báo; Hóa đơn không tính', () => {
    const c = cycleOf(10);
    const views = [view('food', 2_000_000, 900_000), view('bills', 3_000_000, 3_000_000)];
    const p = periodState(views, '2026-11-14', c);
    expect(p).toMatchObject({ flexibleBudget: 2_000_000, flexibleSpent: 900_000, dayIndex: 5, days: 30, daysLeft: 26 });
    expect(p.perDayLeft).toBe(Math.floor(1_100_000 / 26 / 1000) * 1000);
    const a = paceAlert(p)!;
    expect(a.message).toContain('45%');
    expect(a.message).toContain('5/30');
  });

  it('không báo khi đúng nhịp hoặc đã qua nửa kỳ', () => {
    const views = [view('food', 3_000_000, 600_000)];
    expect(paceAlert(periodState(views, '2026-11-06', CALENDAR))).toBeNull(); // 20% sau 6/30
    expect(paceAlert(periodState([view('food', 3_000_000, 2_500_000)], '2026-11-20', CALENDAR))).toBeNull();
  });
});

const budget = (key: string, limit: number): BudgetRow => ({ key: key as 'food', label: key, icon: 'tag', limit, priority: 2 });

/** Ăn uống đúng 100.000đ mỗi ngày từ 01/09 tới hôm nay (20/11): mọi lần mô phỏng như nhau nên số dự báo tính tay được. */
function steadyFood() {
  const today = '2026-11-20';
  const txns: TransactionRow[] = [];
  for (let d = '2026-09-01'; d <= today; d = addDays(d, 1)) txns.push(tx(d, 'food', 100_000));
  const budgets = [budget('food', 2_500_000)];
  const views = buildCategoryViews(budgets, txns.filter((t) => t.date >= '2026-11-01'));
  return { today, txns, budgets, views };
}

describe('dự báo cuối kỳ (cùng mô phỏng với màn Mô phỏng)', () => {
  it('ngày chạm 90%/100% và số vượt', () => {
    const { today, txns, budgets, views } = steadyFood();
    expect(views[0]!.spent).toBe(2_000_000);
    const f = forecastCategories({ userId: 'u', today, cycle: CALENDAR, budgets, txns, views })[0]!;
    expect(f.dailyRate).toBe(100_000);
    expect(f.projected).toBe(2_000_000 + 100_000 * 10);
    expect(f.overBy).toBe(500_000);
    expect(f.date90).toBe('2026-11-23'); // 2.300.000 ≥ 2.250.000
    expect(f.date100).toBe('2026-11-26'); // 2.600.000 > 2.500.000
  });

  it('không dự báo Hóa đơn, không chạm thì null', () => {
    const budgets = [budget('food', 5_000_000), budget('bills', 1_000_000)];
    const txns = [tx('2026-11-20', 'food', 7_000), tx('2026-11-05', 'bills', 900_000)];
    const f = forecastCategories({ userId: 'u', today: '2026-11-20', cycle: CALENDAR, budgets, txns, views: buildCategoryViews(budgets, txns) });
    expect(f).toHaveLength(1);
    expect(f[0]!.date90).toBeNull();
    expect(f[0]!.date100).toBeNull();
  });

  it('Tổng quan và màn Mô phỏng ra cùng số dự kiến từng danh mục', () => {
    const today = '2026-11-18';
    const budgets = buildSeed('demo1', 'u', today).budgets['2026-11']!;
    const txns = patternedHistory('2026-07-01', today).map((t, i) => ({ ...t, id: `h${i}`, userId: 'u' }));
    const views = buildCategoryViews(budgets, txns.filter((t) => t.date >= '2026-11-01'));
    const f = forecastCategories({ userId: 'u', today, cycle: CALENDAR, budgets, txns, views });
    const sim = simulatePeriod({ userId: 'u', today, cycle: CALENDAR, budgets, txns });
    expect(f.length).toBeGreaterThan(2);
    for (const row of f) {
      expect(row.projected).toBe(sim.categories.find((c) => c.key === row.key)!.projected);
      if (row.overBy > 0) expect(row.date100).not.toBeNull();
    }
  });
});

describe('nhận định mỗi ngày', () => {
  it('ưu tiên dự báo vượt, kèm nút Tính thử và số được phép nói', () => {
    const { today, txns, budgets, views } = steadyFood();
    const forecast = forecastCategories({ userId: 'u', today, cycle: CALENDAR, budgets, txns, views });
    const i = pickInsight({ state: periodState(views, today, CALENDAR), pace: null, forecast, views, recentTxns: txns, today })!;
    expect(i.kind).toBe('forecast_over');
    expect(i.fallback).toBe('Nếu cứ chi như mấy ngày qua, food sẽ hết tiền vào ngày 26/11.');
    expect(i.action).toMatchObject({ kind: 'simulate', category: 'food' });
    expect(i.amounts).toContain(500_000);
  });

  it('tuần này cao hơn 40% tuần trước', () => {
    const today = '2026-11-25'; // thứ tư
    const txns = [tx('2026-11-23', 'food', 350_000), tx('2026-11-16', 'food', 250_000)];
    const j = weekJump([view('food', 3_000_000, 600_000)], txns, today)!;
    expect(j.text).toContain('cao hơn 40%');
  });

  it('không có gì đặc biệt → mỗi ngày chi tối đa X', () => {
    const views = [view('food', 3_000_000, 100_000)];
    const i = pickInsight({ state: periodState(views, '2026-11-25', CALENDAR), pace: null, forecast: [], views, recentTxns: [], today: '2026-11-25' })!;
    expect(i.kind).toBe('per_day');
    expect(i.fallback).toBe('Còn 6 ngày nữa là hết kỳ lương này. Mỗi ngày chi không quá 483.000đ là vừa đủ.');
  });

  it('ngày cuối kỳ: không nói "mỗi ngày" (UAT 30/11)', () => {
    const views = [view('food', 3_000_000, 100_000)];
    const i = pickInsight({ state: periodState(views, '2026-11-30', CALENDAR), pace: null, forecast: [], views, recentTxns: [], today: '2026-11-30' })!;
    expect(i.fallback).toMatch(/^Hôm nay là ngày cuối kỳ: bạn còn chi được tối đa [\d.]+đ mà vẫn trong ngân sách\.$/);
  });

  it('thứ sáu nào cũng vượt mục tiêu ngày', () => {
    const today = '2026-11-28'; // thứ bảy
    const fridays = new Set(['2026-11-27', '2026-11-20', '2026-11-13', '2026-11-06']);
    const views = [view('food', 3_000_000, 100_000)];
    const i = pickInsight({
      state: periodState(views, today, CALENDAR),
      pace: null,
      forecast: [],
      views,
      recentTxns: [],
      today,
      spentOn: (d) => (fridays.has(d) ? 300_000 : 50_000),
      goalOf: () => 100_000,
    })!;
    expect(i.kind).toBe('weekday_pattern');
    expect(i.fallback).toContain('Thứ sáu');
  });

  it('LLM viết lại: số lạ hoặc chữ "AI" → về câu mẫu; mock → câu mẫu', async () => {
    clearInsightCache();
    const draft = { kind: 'per_day' as const, fallback: 'Còn 6 ngày, mỗi ngày chi tối đa 483.000đ là đủ.', category: null, action: null };
    const mk = (text: string) => {
      const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
      Object.defineProperty(g, 'providerName', { get: () => 'fake' });
      g.complete = async (_r: LlmRequest) => ({ text, provider: 'fake', model: 'f', latencyMs: 1, inputTokens: null, outputTokens: null });
      return g;
    };
    expect((await rewriteInsight(mk('Bạn còn 6 ngày, mỗi ngày tiêu tối đa 483.000đ nhé.'), 'u|a', draft, [483_000])).source).toBe('llm');
    expect((await rewriteInsight(mk('Mỗi ngày tiêu 600.000đ.'), 'u|b', draft, [483_000])).text).toBe(draft.fallback);
    expect((await rewriteInsight(mk('Trợ lý AI khuyên mỗi ngày 483.000đ.'), 'u|c', draft, [483_000])).source).toBe('template');
    const mock = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
    expect((await rewriteInsight(mock, 'u|d', draft, [483_000])).source).toBe('template');
  });
});

describe('thử trước khi chi', () => {
  it('vượt danh mục → gợi ý lấy bù, streak gãy', () => {
    const views = [view('shopping', 1_000_000, 500_000, 2), view('entertainment', 800_000, 200_000, 1)];
    const r = simulateSpend({ views, amount: 1_200_000, category: 'shopping' as never, label: 'Mua sắm', daysLeft: 10, streak: { count: 5, dailyGoal: 150_000, todaySpent: 50_000, metToday: true } });
    expect(r.status).toBe('over');
    expect(r.remainingAfter).toBe(-700_000);
    expect(r.streak.breaks).toBe(true);
    expect(r.suggestions[0]).toMatchObject({ fromCategory: 'entertainment', transferAmount: 600_000 });
    expect(r.perDayAfter).toBeLessThan(r.perDayBefore!);
    expect(r.summary).toContain('Streak 5 ngày sẽ gãy');
  });

  it('Hóa đơn không ảnh hưởng streak; vẫn đủ → ok', () => {
    const r = simulateSpend({ views: [view('bills', 2_000_000, 0)], amount: 500_000, category: 'bills' as never, label: 'Hóa đơn', daysLeft: 10, streak: { count: 2, dailyGoal: 100_000, todaySpent: 0, metToday: false } });
    expect(r.status).toBe('ok');
    expect(r.streak).toMatchObject({ breaks: false, affected: false });
  });
});

describe('gợi ý danh mục', () => {
  it('luật từ khoá, không dấu, cụm dài thắng', () => {
    expect(ruleCategory('Highlands')).toBe('food');
    expect(ruleCategory('tra sua')).toBe('food');
    expect(ruleCategory('GrabBike về nhà')).toBe('transport');
    expect(ruleCategory('Tiền điện tháng 11')).toBe('bills');
    expect(ruleCategory('đẹp trai')).toBeNull();
  });

  it('lịch sử của chính người dùng thắng luật khi trùng nơi chi', async () => {
    const history = [tx('2026-11-01', 'entertainment', 50_000, 'Highlands'), tx('2026-11-02', 'entertainment', 50_000, 'highlands ')];
    expect(await categorize({ merchant: 'Highlands', categories: CATS, history })).toEqual({ category: 'entertainment', source: 'history' });
  });

  it('LLM chỉ nhận mô tả đã bỏ tên nơi chi', async () => {
    const seen: string[] = [];
    const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
    Object.defineProperty(g, 'providerName', { get: () => 'fake' });
    g.complete = async (r: LlmRequest) => {
      seen.push(JSON.stringify(r.messages));
      return { text: '{"category":"other"}', provider: 'fake', model: 'f', latencyMs: 1, inputTokens: null, outputTokens: null };
    };
    const out = await categorize({ merchant: 'Tiệm Cô Ba', description: 'quà cho mẹ ở Tiệm Cô Ba', categories: CATS, history: [], llm: g });
    expect(out).toEqual({ category: 'other', source: 'llm' });
    expect(seen.join()).not.toContain('Cô Ba');
    expect(stripMerchant('abc Tiệm X def', 'Tiệm X')).toBe('abc def');
  });
});

describe('ghi chi bằng lời', () => {
  const env = { today: '2026-11-30', periodStart: '2026-11-01', categories: CATS, history: [] };

  it('tách 2 khoản, danh mục và ngày', async () => {
    const r = await parseCapture('cà phê 45k sáng nay, trà sữa 30k chiều', env);
    expect(r.items.map((i) => [i.amount, i.category, i.date])).toEqual([
      [45_000, 'food', '2026-11-30'],
      [30_000, 'food', '2026-11-30'],
    ]);
  });

  it('"tr", số trần, hôm qua, thứ, dd/mm; ngày trước đầu kỳ → hôm nay', async () => {
    expect(segmentAmount('tiền điện 1tr2')).toBe(1_200_000);
    expect(segmentAmount('phở 50')).toBe(50_000);
    expect(parseDate('hom qua', '2026-11-30')).toBe('2026-11-29');
    expect(parseDate('thu bay', '2026-11-30')).toBe('2026-11-28');
    expect(parseDate('ngay 28/11', '2026-11-30')).toBe('2026-11-28');
    expect(parseDate('ngay 5/12', '2026-11-30')).toBe('2025-12-05');
    const r = await parseCapture('ăn trưa 40k ngày 20/10', env);
    expect(r.items[0]!.date).toBe('2026-11-30');
  });

  it('câu nói liền không dấu phẩy: tách theo từng số tiền', async () => {
    expect(splitSegments('sáng cà phê 35k trưa cơm tấm 50k tối grab 40k')).toEqual(['sáng cà phê 35k', 'trưa cơm tấm 50k', 'tối grab 40k']);
    const r = await parseCapture('sáng cà phê 35k trưa cơm tấm 50k tối grab 40k', env);
    expect(r.items.map((i) => [i.amount, i.category])).toEqual([
      [35_000, 'food'],
      [50_000, 'food'],
      [40_000, 'transport'],
    ]);
    // Một số tiền thì không cắt; "1tr2" vẫn là một cụm.
    expect(splitSegments('tiền điện tháng này 1tr2')).toEqual(['tiền điện tháng này 1tr2']);
  });

  it('giữ "1,5tr" khi tách theo dấu phẩy', () => {
    expect(splitSegments('áo 1,5tr, giày 800k')).toEqual(['áo 1,5tr', 'giày 800k']);
  });

  it('LLM bịa số → bỏ kết quả LLM, giữ bộ tách', async () => {
    const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
    Object.defineProperty(g, 'providerName', { get: () => 'fake' });
    g.complete = async () => ({ text: '{"items":[{"amount":999000,"description":"x"},{"amount":45000,"description":"y"}]}', provider: 'fake', model: 'f', latencyMs: 1, inputTokens: null, outputTokens: null });
    // "45k cafe 30k" có 2 số nhưng bộ tách chỉ ra 1 đoạn → gọi LLM.
    const r = await parseCapture('45k cafe 30k', { ...env, llm: g });
    expect(r.source).toBe('parser');
    expect(r.items.every((i) => i.amount !== 999_000)).toBe(true);
  });
});

describe('vì sao vượt', () => {
  it('chi nhiều lần hơn', () => {
    const cur = Array.from({ length: 10 }, (_, i) => tx(`2026-11-${String(i + 1).padStart(2, '0')}`, 'food', 50_000));
    const prev = Array.from({ length: 4 }, (_, i) => tx(`2026-10-${String(i + 1).padStart(2, '0')}`, 'food', 50_000));
    const r = frequencyVsTicket(cur, prev, 'food' as never);
    expect(r.driver).toBe('frequency');
    expect(r.fromFrequency).toBe(300_000);
    expect(r.fromTicket).toBe(0);
  });

  it('mỗi lần nhiều tiền hơn, và khoản bất thường', () => {
    const cur = [tx('2026-11-01', 'food', 100_000), tx('2026-11-02', 'food', 100_000), tx('2026-11-03', 'food', 120_000), tx('2026-11-04', 'food', 600_000)];
    const prev = [tx('2026-10-01', 'food', 50_000), tx('2026-10-02', 'food', 50_000), tx('2026-10-03', 'food', 60_000), tx('2026-10-04', 'food', 40_000)];
    const r = frequencyVsTicket(cur, prev, 'food' as never);
    expect(r.driver).toBe('ticket');
    expect(outliersOf(cur)[0]).toMatchObject({ amount: 600_000 });
  });

  it('theo thứ: dồn vào cuối tuần', () => {
    const r = weekdayBreakdown([tx('2026-11-28', 'food', 300_000), tx('2026-11-21', 'food', 300_000), tx('2026-11-24', 'food', 50_000)], 'food' as never, '2026-11-17', '2026-11-30');
    expect(r.peak!.name).toBe('Thứ bảy');
    expect(r.rows[0]!.name).toBe('Thứ hai');
  });
});

describe('đề xuất ngân sách kỳ sau và mục tiêu tiết kiệm', () => {
  const B = (key: string, limit: number, priority: 1 | 2 | 3) => ({ key: key as 'food', label: key, icon: 'tag', limit, priority });
  it('tăng Ăn uống, giảm Mua sắm vì 3 kỳ liền lấy bù; tổng không vượt hiện tại', () => {
    const current = [B('food', 2_000_000, 3), B('shopping', 1_500_000, 1), B('bills', 1_000_000, 3)];
    const realloc = (month: string) => [{ id: month, userId: 'u', month, fromCategory: 'shopping' as never, toCategory: 'food' as never, amount: 200_000, appliedAt: `${month}-20T00:00:00Z` }];
    const periods = ['2026-08', '2026-09', '2026-10'].map((key) => ({ key, spent: new Map([['food', 2_200_000], ['shopping', 1_100_000], ['bills', 1_000_000]]), reallocs: realloc(key) }));
    const items = proposeBudget({ current, periods });
    const food = items.find((i) => i.key === 'food')!;
    const shop = items.find((i) => i.key === 'shopping')!;
    expect(food.proposed!).toBeGreaterThan(2_000_000);
    expect(shop.proposed!).toBeLessThan(1_500_000);
    expect(items.reduce((s, i) => s + (i.proposed ?? 0), 0)).toBeLessThanOrEqual(4_500_000);
    expect(food.reason).toContain('3 kỳ liền');
    expect(shop.reason).toContain('lấy bù từ đây');
  });

  // QC vòng 4 (R4-956..959): trước đây cắt Mua sắm xuống dưới mức đã chi để giữ tổng; giờ không đề xuất dưới mức chi thường.
  it('đề xuất vượt tổng hiện tại → chỉ cắt phần đệm, không dưới mức chi thường; không cân được thì tổng tăng', () => {
    const current = [B('food', 1_000_000, 3), B('shopping', 1_000_000, 1)];
    const periods = [{ key: '2026-10', spent: new Map([['food', 1_500_000], ['shopping', 900_000]]), reallocs: [] }];
    const items = proposeBudget({ current, periods });
    const food = items.find((i) => i.key === 'food')!;
    const shop = items.find((i) => i.key === 'shopping')!;
    expect(shop.proposed!).toBeGreaterThanOrEqual(900_000);
    expect(food.proposed!).toBeGreaterThanOrEqual(1_500_000);
    expect(shop.reason).toMatch(/^Giảm 100\.000đ: .*900\.000đ, thấp hơn hạn mức 1\.000\.000đ/);
    expect(food.reason).toMatch(/^Tăng .*thường chi khoảng 1\.500\.000đ, hạn mức đang 1\.000\.000đ/);
  });

  it('3 triệu trong 2 tháng: 1.500.000đ mỗi kỳ, 3 phương án', () => {
    const p = planSavings(3_000_000, 2, [
      { key: 'food' as never, label: 'Ăn uống', priority: 3, limit: 3_000_000, avgSpent: 2_900_000 },
      { key: 'shopping' as never, label: 'Mua sắm', priority: 1, limit: 2_000_000, avgSpent: 1_000_000 },
      { key: 'entertainment' as never, label: 'Giải trí', priority: 1, limit: 1_000_000, avgSpent: 900_000 },
    ]);
    expect(p.perMonth).toBe(1_500_000);
    expect(p.options).toHaveLength(3);
    const low = p.options[0]!;
    expect(low.cuts.every((c) => c.key !== 'food' || low.cuts.length > 2)).toBe(true);
    expect(p.options[2]!.cuts[0]!.key).toBe('shopping');
  });
});

describe('API trợ lý', () => {
  const H = { 'x-demo-user': 'demo1' };
  const app = () => createApp({ cfg: loadConfig() }).app;

  it('GET /insights có kỳ, mỗi ngày còn chi được, dự báo và một nhận định', async () => {
    const r = await request(app()).get('/api/insights').set(H).expect(200);
    expect(r.body.period.key).toBeTruthy();
    expect(Array.isArray(r.body.forecast)).toBe(true);
    expect(r.body.insight).toMatchObject({ source: 'template' });
    expect(r.body.insight.text).toBe(r.body.insight.fallback);
  });

  it('POST /simulate không ghi gì', async () => {
    const repo = new MemoryRepo();
    const a = createApp({ cfg: loadConfig(), repo }).app;
    const before = (await repo.listTransactions('u_demo1', '2000-01-01', todayVN())).length;
    const r = await request(a).post('/api/simulate').set(H).send({ amount: 1_200_000, category: 'shopping' }).expect(200);
    expect(r.body).toMatchObject({ category: 'shopping', label: 'Mua sắm' });
    expect(r.body.summary).toBeTruthy();
    expect((await repo.listTransactions('u_demo1', '2000-01-01', todayVN())).length).toBe(before);
    await request(a).post('/api/simulate').set(H).send({ amount: -1, category: 'shopping' }).expect(400);
  });

  it('GET /categorize và POST /transactions/parse', async () => {
    const a = app();
    expect((await request(a).get('/api/categorize').query({ merchant: 'Highlands' }).set(H).expect(200)).body).toMatchObject({ category: 'food', label: 'Ăn uống', source: 'rule' });
    const p = await request(a).post('/api/transactions/parse').set(H).send({ text: 'grab 32k, cơm tấm 40k' }).expect(200);
    expect(p.body.items.map((i: { amount: number }) => i.amount)).toEqual([32_000, 40_000]);
    const none = await request(a).post('/api/transactions/parse').set(H).send({ text: 'xin chào' }).expect(200);
    expect(none.body.items).toEqual([]);
    expect(none.body.message).toBeTruthy();
  });

  it('parse-receipt tắt mặc định → 501; ảnh lớn không bị chặn bởi giới hạn 100kb chung', async () => {
    const big = `data:image/png;base64,${'A'.repeat(200_000)}`;
    const r = await request(app()).post('/api/transactions/parse-receipt').set(H).send({ image: big }).expect(501);
    expect(r.body.error.code).toBe('vision_disabled');
  });

  // QC vòng 4: bỏ ràng buộc "tổng không vượt hiện tại" (ép đề xuất dưới mức chi thật); giờ khoá: không dưới mức chi thường, tổng khớp từng dòng.
  it('GET /budget/proposal: không danh mục linh hoạt nào dưới mức chi thường, tổng khớp', async () => {
    const r = await request(app()).get('/api/budget/proposal').set(H).expect(200);
    expect(r.body.ready).toBe(true);
    const items = r.body.items as { key: string; proposed: number | null; avgSpent: number }[];
    for (const i of items) if (i.key !== 'bills' && i.proposed !== null && i.avgSpent > 0) expect(i.proposed, i.key).toBeGreaterThanOrEqual(i.avgSpent);
    expect(r.body.totalProposed).toBe(items.reduce((s, i) => s + (i.proposed ?? 0), 0));
  });

  it('ghi khoản chi kèm suggested_category vẫn 201', async () => {
    await request(app()).post('/api/transactions').set(H).send({ amount: 10_000, category: 'food', suggested_category: 'food' }).expect(201);
  });
});

describe('tool agent mới', () => {
  it('frequency_vs_ticket, breakdown_by_weekday, plan_savings_goal chạy được và không lộ tên nơi chi', async () => {
    const repo = new MemoryRepo();
    const env: ToolEnv = { repo, userId: 'u_demo1', ctx: await buildFinanceContext(repo, 'u_demo1') };
    for (const [name, args] of [
      ['frequency_vs_ticket', { category: 'food' }],
      ['breakdown_by_weekday', {}],
      ['plan_savings_goal', { amount: 3_000_000, months: 2 }],
    ] as const) {
      const out = await runTool(name, args, env);
      expect(out.ok).toBe(true);
      expect(out.amounts.length).toBeGreaterThan(0);
      expect(out.content).not.toMatch(/Lẩu Phan|merchant/);
    }
    const plan = JSON.parse((await runTool('plan_savings_goal', { amount: 3_000_000, months: 2 }, env)).content);
    expect(plan.moi_ky_can_de_danh).toBe('1.500.000đ');
  });
});

describe('[R4-956..962] đề xuất ngân sách không mâu thuẫn với mức đã chi (QC vòng 4)', () => {
  const B = (key: string, limit: number, priority: 1 | 2 | 3) => ({ key: key as 'food', label: key, icon: 'tag', limit, priority });
  // Số của demo1 trong báo cáo QC: 2 kỳ đã qua + kỳ đang chạy (đã ngoại suy)
  const current = [B('food', 2_000_000, 3), B('transport', 800_000, 2), B('shopping', 1_500_000, 1), B('entertainment', 500_000, 1), B('bills', 1_200_000, 3), B('other', 300_000, 1)];
  const p = (key: string, food: number, transport: number, shopping: number, ent: number, bills: number, other: number) => ({
    key,
    spent: new Map([['food', food], ['transport', transport], ['shopping', shopping], ['entertainment', ent], ['bills', bills], ['other', other]]),
    reallocs: [],
  });
  const periods = [p('2026-10', 2_300_000, 700_000, 1_300_000, 450_000, 3_620_000, 100_000), p('2026-11', 2_150_000, 660_000, 1_200_000, 500_000, 1_150_000, 150_000), p('2026-12', 2_226_000, 681_000, 1_252_000, 475_000, 1_150_000, 120_000)];
  const items = proposeBudget({ current, periods });
  it('không danh mục linh hoạt nào được đề xuất thấp hơn mức chi thường', () => {
    for (const i of items.filter((x) => x.key !== 'bills')) expect(i.proposed!, i.key).toBeGreaterThanOrEqual(i.avgSpent);
  });
  it('Hóa đơn dùng trung vị, một tháng đột biến không làm đề xuất tăng gấp đôi', () => {
    const bills = items.find((i) => i.key === 'bills')!;
    expect(bills.avgSpent).toBe(1_150_000);
    expect(bills.proposed!).toBeLessThanOrEqual(1_200_000);
  });
  it('câu lý do đúng chiều: giảm chỉ khi chi thường thấp hơn hạn mức, tăng khi cao hơn', () => {
    for (const i of items) {
      if (!i.reason) continue;
      if (i.reason.startsWith('Giảm')) expect(i.avgSpent, i.key).toBeLessThan(i.current!);
      if (i.reason.startsWith('Tăng') && !i.reason.includes('lấy bù')) expect(i.avgSpent, i.key).toBeGreaterThan(i.current!);
    }
    expect(items.find((i) => i.key === 'food')!.reason).toMatch(/^Tăng/);
  });
  it('median: số chẵn lấy trung bình hai số giữa', async () => {
    const { median } = await import('../src/services/planning');
    expect(median([3_620_000, 1_150_000, 1_150_000])).toBe(1_150_000);
    expect(median([1, 3])).toBe(2);
    expect(median([])).toBe(0);
  });
});
