import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { runSim, simSummary, type SimModel } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { buildSeed, patternedHistory } from '../src/data/seed';
import type { TransactionRow } from '../src/data/types';
import { cycleOf } from '../src/lib/time';
import { buildSimModel, simulatePeriod } from '../src/services/spendSim';

const budgets = buildSeed('demo1', 'u', '2026-11-12').budgets['2026-11']!;
const txns: TransactionRow[] = patternedHistory('2026-07-01', '2026-11-02').map((t, i) => ({ ...t, id: String(i), userId: 'u' }));
const input = { userId: 'u', today: '2026-11-03', cycle: cycleOf(1), budgets, txns };
const model: SimModel = JSON.parse(JSON.stringify(buildSimModel(input))); // đi qua JSON như khi gửi về web
const base = runSim(model);
const cat = (r: ReturnType<typeof runSim>, k: string) => r.categories.find((c) => c.key === k)!;

describe('runSim: kịch bản chỉnh tay, đổi ngay trên máy', () => {
  it('kịch bản trống = kết quả API cũ; chạy lại ra đúng số', () => {
    expect(base.projected).toBe(simulatePeriod(input).projected);
    expect(runSim(model).projected).toBe(base.projected);
    // Mỗi lần bấm nút trên web là một lần runSim: phải đủ nhanh để thấy đổi ngay. Lấy lần nhanh nhất trong 10 lần để
    // không báo lỗi giả khi cả bộ test chạy song song tranh CPU.
    let best = Infinity;
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      runSim(model, { catScale: { food: 0.9 } });
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(40);
  });

  it('giảm Ăn uống 30%: chỉ Ăn uống đổi (cùng chuỗi ngẫu nhiên), tổng giảm tương ứng', () => {
    const r = runSim(model, { catScale: { food: 0.7 } });
    expect(cat(r, 'food').projected).toBeLessThan(cat(base, 'food').projected * 0.8);
    expect(cat(r, 'shopping').projected).toBe(cat(base, 'shopping').projected);
    expect(cat(r, 'transport').projected).toBe(cat(base, 'transport').projected);
    expect(r.projected).toBeLessThan(base.projected);
    expect(r.endBalance!).toBeGreaterThan(base.endBalance!);
  });

  it('cuối tuần chi một nửa: ngày cuối tuần giảm, ngày thường giữ nguyên', () => {
    const r = runSim(model, { weekendScale: 0.5 });
    const sat = (x: typeof base) => x.days.filter((d) => d.actual === null && d.weekday === 6).reduce((s, d) => s + d.expected, 0);
    const tue = (x: typeof base) => x.days.filter((d) => d.actual === null && d.weekday === 2).reduce((s, d) => s + d.expected, 0);
    expect(sat(r)).toBeLessThan(sat(base) * 0.7);
    expect(tue(r)).toBe(tue(base));
    // Mức nên chi dồn sang các ngày khác vì cuối tuần chi ít đi.
    expect(r.allowance.weekday!).toBeGreaterThan(base.allowance.weekday!);
  });

  it('1 ngày không chi mỗi tuần: rơi vào thứ ít chi nhất, các ngày đó 0đ và không được phân bổ', () => {
    const r = runSim(model, { noSpendDays: 1 });
    expect(r.noSpendWeekdays).toHaveLength(1);
    const wd = r.noSpendWeekdays[0]!;
    expect(wd).toBeGreaterThanOrEqual(1);
    expect(wd).toBeLessThanOrEqual(5);
    for (const d of r.days.filter((x) => x.actual === null && x.weekday === wd)) {
      expect(d.expected).toBe(0);
      expect(d.allowance).toBe(0);
    }
    expect(r.projected).toBeLessThan(base.projected);
  });

  it('tăng hạn mức một danh mục: ngân sách linh hoạt tăng, khả năng vượt không tăng', () => {
    const r = runSim(model, { limitDelta: { food: 500_000 } });
    expect(r.flexibleBudget).toBe(base.flexibleBudget! + 500_000);
    expect(cat(r, 'food').limit).toBe(cat(base, 'food').limit! + 500_000);
    expect(r.overProb!).toBeLessThanOrEqual(base.overProb!);
    expect(r.projected).toBe(base.projected);
  });

  it('nhiều khoản dự định chi: cộng đúng ngày; chi cố định thì vào hoá đơn, không vào chi linh hoạt', () => {
    const r = runSim(model, {
      planned: [
        { amount: 1_000_000, category: 'shopping', date: '2026-11-10' },
        { amount: 500_000, category: 'entertainment', date: '2026-11-10' },
        { amount: 300_000, category: 'bills', date: '2026-11-12' },
        { amount: 999_000, category: 'food', date: '2025-01-01' }, // ngoài kỳ: bỏ
      ],
    });
    expect(r.plannedList).toHaveLength(3);
    expect(r.days.find((d) => d.date === '2026-11-10')!.planned).toBe(1_500_000);
    expect(r.days.find((d) => d.date === '2026-11-12')!.bills).toBeGreaterThanOrEqual(300_000);
    expect(r.projected - base.projected).toBe(1_500_000);
  });

  it('mục tiêu để dành: mức nên chi giảm, có xác suất đạt và mức cần cắt mỗi ngày', () => {
    const r = runSim(model, { savingsGoal: 800_000 });
    expect(r.goal?.target).toBe(800_000);
    expect(r.goal!.reachProb).toBeGreaterThanOrEqual(0);
    expect(r.goal!.reachProb).toBeLessThanOrEqual(1);
    const sumAllow = (x: typeof base) => x.days.reduce((s, d) => s + (d.allowance ?? 0), 0);
    expect(sumAllow(r)).toBeLessThan(sumAllow(base) - 700_000);
    // Cắt Ăn uống mạnh thì dễ đạt mục tiêu hơn.
    expect(runSim(model, { savingsGoal: 800_000, catScale: { food: 0.5, shopping: 0.5 } }).goal!.reachProb).toBeGreaterThanOrEqual(r.goal!.reachProb);
  });

  it('UAT: tiềm năng tiết kiệm, đường mức chi thường lệ, đường theo danh mục chỉ khi xin', () => {
    expect(base.savingsAmount).toBe(base.flexibleBudget! - base.projected);
    expect(base.savingsPotentialPct).toBeCloseTo(base.savingsAmount! / base.flexibleBudget!, 2);
    expect(base.keepWithinProb).toBeCloseTo(1 - base.overProb!, 2);
    // Mặc định không tính đường theo danh mục (nhanh cho mỗi lần kéo).
    expect(Object.keys(base.catDays)).toEqual([]);
    const r = runSim(model, {}, undefined, { categorySeries: ['food'] });
    expect(r.catDays.food).toHaveLength(r.days.length);
    expect(r.catDays.food!.at(-1)!.cumExpected).toBe(r.categories.find((c) => c.key === 'food')!.projected);
    // Mức chi thường lệ: cộng dồn tăng dần, đủ số ngày của kỳ.
    expect(r.benchmark).toHaveLength(r.days.length);
    for (let i = 1; i < r.benchmark.length; i++) expect(r.benchmark[i]!.cum).toBeGreaterThanOrEqual(r.benchmark[i - 1]!.cum);
    expect(r.catBenchmark.food!.at(-1)!.cum).toBeGreaterThan(0);
  });

  it('simSummary cho thử thách tuần: dự kiến chi, khoản sắp chi, mức nên chi từng ngày', () => {
    const sum = simSummary(model, { planned: [{ amount: 500_000, category: 'shopping', date: '2026-11-10' }] });
    expect(sum.plannedOneOffs).toHaveLength(1);
    expect(sum.projectedSpend).toBe(runSim(model, { planned: [{ amount: 500_000, category: 'shopping', date: '2026-11-10' }] }).projected);
    expect(sum.dailyAllowance).toHaveLength(model.future.length);
    expect(sum.dailyAllowance.every((d) => d.amount >= 0)).toBe(true);
  });

  it('API /simulate/model trả mô hình chạy được', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }) });
    const m = (await request(app).post('/api/simulate/model').set({ 'x-demo-user': 'demo1' }).send({ target: 'next' }).expect(200)).body as SimModel;
    expect(m.target).toBe('next');
    expect(m.future.length).toBeGreaterThan(27);
    expect(runSim(m, { catScale: { food: 0.8 } }).projected).toBeLessThan(runSim(m).projected);
  });
});
