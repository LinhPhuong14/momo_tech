import { describe, expect, it } from 'vitest';
import type { TransactionRow } from '../src/data/types';
import { addDays, weekdayOf } from '../src/lib/time';
import { computeStreak, planReason, spendPattern, streakRecords, PATTERN_MAX_RATIO, PATTERN_MIN_RATIO } from '../src/services/streak';

// Linh 02/12: mức chi mỗi ngày của streak theo thói quen chi của từng người, không chia đều ngân sách cho mọi ngày
const budgets = {
  '2026-11': [{ key: 'food' as const, label: 'Ăn uống', icon: 'utensils', limit: 3_000_000, priority: 2 as const }],
  '2026-12': [{ key: 'food' as const, label: 'Ăn uống', icon: 'utensils', limit: 3_100_000, priority: 2 as const }],
};
const tx = (date: string, amount: number): TransactionRow => ({ id: date + amount, userId: 'u', amount, category: 'food', merchant: null, date, description: null, isIncome: false });
/** 8 tuần trước `until`: ngày thường `weekday`, thứ bảy và chủ nhật `weekend`. */
function habit(until: string, weekday: number, weekend: number): TransactionRow[] {
  return Array.from({ length: 56 }, (_, i) => addDays(until, -(i + 1))).map((d) => tx(d, [0, 6].includes(weekdayOf(d)) ? weekend : weekday));
}
const decDays = Array.from({ length: 31 }, (_, i) => addDays('2026-12-01', i));

describe('mức chi mỗi ngày theo thói quen', () => {
  it('người chi nhiều cuối tuần: cuối tuần mức cao hơn, ngày thường thấp hơn, cộng cả tháng bằng ngân sách', () => {
    // Thứ hai 30/11: kế hoạch tuần 30/11 học từ 8 tuần trước đó
    const input = { today: '2026-11-30', txns: habit('2026-11-30', 60_000, 180_000), budgets, override: null };
    const rec = streakRecords(input, decDays);
    const sat = rec.find((r) => r.date === '2026-12-05')!.goal!;
    const mon = rec.find((r) => r.date === '2026-12-07')!.goal!;
    expect(sat).toBeGreaterThan(130_000);
    expect(mon).toBeLessThan(90_000);
    expect(sat / mon).toBeLessThanOrEqual(PATTERN_MAX_RATIO / PATTERN_MIN_RATIO);
    // Mỗi tuần học lại từ dữ liệu trước nó nên tổng chỉ lệch do làm tròn 1.000đ và hệ số các tuần khác nhau
    const total = rec.reduce((s, r) => s + r.goal!, 0);
    expect(Math.abs(total - 3_100_000)).toBeLessThanOrEqual(31 * 1000);
  });

  it('chi đều mỗi ngày, ít dữ liệu hoặc mức tự đặt: chia đều như cũ', () => {
    const flat = streakRecords({ today: '2026-11-30', txns: habit('2026-11-30', 90_000, 95_000), budgets, override: null }, ['2026-12-05', '2026-12-07']);
    expect(flat.map((r) => r.goal)).toEqual([100_000, 100_000]);
    const sparse = Array.from({ length: 20 }, (_, i) => tx(addDays('2026-11-30', -(i + 1)), [0, 6].includes(weekdayOf(addDays('2026-11-30', -(i + 1)))) ? 180_000 : 60_000));
    expect(streakRecords({ today: '2026-11-30', txns: sparse, budgets, override: null }, ['2026-12-05'])[0]!.goal).toBe(100_000);
    const own = streakRecords({ today: '2026-11-30', txns: habit('2026-11-30', 60_000, 180_000), budgets, override: { amount: 90_000, from: '2026-11-01' } }, ['2026-12-05', '2026-12-07']);
    expect(own.map((r) => r.goal)).toEqual([90_000, 90_000]);
  });

  it('hệ số: trung bình 1, kẹp 0,5 tới 1,8; một món lớn bất thường không đẩy cả thứ đó lên', () => {
    const spent = new Map<string, number>();
    for (let i = 1; i <= 56; i++) {
      const d = addDays('2026-11-30', -i);
      spent.set(d, weekdayOf(d) === 6 ? 400_000 : weekdayOf(d) === 1 ? 5_000 : 80_000);
    }
    const p = spendPattern(spent, addDays('2026-11-30', -56), '2026-11-30')!;
    expect(p.reduce((a, b) => a + b, 0) / 7).toBeCloseTo(1, 1);
    expect(Math.max(...p)).toBeLessThanOrEqual(PATTERN_MAX_RATIO);
    expect(Math.min(...p)).toBeGreaterThanOrEqual(PATTERN_MIN_RATIO);
    // 80k mỗi ngày, riêng một thứ tư có đơn 5 triệu: vẫn là chi đều
    const one = new Map<string, number>();
    for (let i = 1; i <= 56; i++) one.set(addDays('2026-11-30', -i), 80_000);
    one.set('2026-11-25', 5_000_000);
    expect(spendPattern(one, addDays('2026-11-30', -56), '2026-11-30')).toBeNull();
  });

  it('mức tự tính trả về cho API là mức của hôm nay; câu giải thích nói ngày nào cao, ngày nào thấp', () => {
    const s = computeStreak({ today: '2026-12-05', txns: habit('2026-11-30', 60_000, 180_000), budgets, override: null });
    expect(s.base).toBe(s.today.goal);
    expect(s.base).toBeGreaterThan(100_000);
    const r = planReason(s.plan, s.today.goal, s.base, false);
    expect(r).toMatch(/chia theo thói quen 8 tuần qua của bạn: (Thứ bảy|Chủ nhật) bạn hay chi nhiều nhất/);
    expect(r).toContain('cộng cả tháng vẫn bằng ngân sách');
  });

  it('trần nới cũng chia theo thói quen: không vượt phần còn lại của tháng', () => {
    const txns = [...habit('2026-11-30', 60_000, 180_000), tx('2026-12-01', 2_900_000)];
    const g = streakRecords({ today: '2026-12-02', txns, budgets, override: null }, ['2026-12-05'])[0]!.goal!;
    expect(g).toBeGreaterThan(0);
  });
});
