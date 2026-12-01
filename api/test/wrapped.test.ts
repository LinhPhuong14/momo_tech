import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { StreakDay } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { ReallocationRow, TransactionRow } from '../src/data/types';
import { addMonths, currentMonthVN, previousMonth } from '../src/lib/time';
import { buildWrapped, longestStreak, type WrappedInput } from '../src/services/wrapped';

let n = 0;
const tx = (category: TransactionRow['category'], amount: number, date: string, isIncome = false): TransactionRow => ({
  id: String(n++),
  userId: 'u',
  amount,
  category,
  merchant: 'Quán A',
  date,
  description: null,
  isIncome,
});
const day = (date: string, status: StreakDay['status']): StreakDay => ({ date, spent: 0, goal: 100_000, status });
const realloc = (month: string, amount: number): ReallocationRow => ({ id: String(n++), userId: 'u', month, fromCategory: 'shopping', toCategory: 'food', amount, appliedAt: '' });
const LABELS: Record<string, string> = { food: 'Ăn uống', shopping: 'Mua sắm', bills: 'Hoá đơn', transport: 'Di chuyển' };

function input(over: Partial<WrappedInput>): WrappedInput {
  return { month: '2026-11', prevMonth: '2026-10', txns: [], reallocations: [], streakDays: [], label: (k) => ({ label: LABELS[k] ?? k, icon: 'tag' }), ...over };
}
const card = (r: ReturnType<typeof buildWrapped>, kind: string) => r.cards.find((c) => c.kind === kind);

describe('longestStreak', () => {
  it('ngày không chi không làm đứt chuỗi và không được cộng; vượt hoặc không có ngân sách thì đứt', () => {
    const d = (s: StreakDay['status'][]) => s.map((x, i) => day(`2026-11-${String(i + 1).padStart(2, '0')}`, x));
    expect(longestStreak(d(['met', 'met', 'no_data', 'met', 'missed', 'met']))).toBe(3);
    expect(longestStreak(d(['met', 'no_goal', 'met', 'met']))).toBe(2);
    expect(longestStreak(d(['no_data', 'missed']))).toBe(0);
  });
});

describe('buildWrapped', () => {
  const txns = [
    tx('food', 100_000, '2026-11-02'),
    tx('food', 100_000, '2026-11-03'),
    tx('shopping', 500_000, '2026-11-07'),
    tx('food', 100_000, '2026-11-07'),
    tx('food', 200_000, '2026-11-09'),
    tx('bills', 5_000_000, '2026-11-05'),
    tx('food', 9_000_000, '2026-11-10', true), // khoản thu
    tx('food', 600_000, '2026-10-05'),
    tx('shopping', 800_000, '2026-10-06'),
    tx('bills', 5_000_000, '2026-10-05'),
  ];

  it('danh mục chi nhiều nhất bỏ Hoá đơn và khoản thu, % trên tổng chi linh hoạt', () => {
    const r = buildWrapped(input({ txns }));
    expect(card(r, 'top_category')).toMatchObject({ value: '50%', detail: 'Ăn uống' }); // 500.000 / 1.000.000
    expect(r.share.top_category).toEqual({ label: 'Ăn uống', pct: 50 });
  });

  it('ngày chi lớn nhất so với trung vị các ngày có chi', () => {
    const r = buildWrapped(input({ txns }));
    // ngày: 02 100k, 03 100k, 07 600k, 09 200k → trung vị 150k, 600/150 = 4
    expect(card(r, 'biggest_day')).toMatchObject({ value: '×4', detail: 'Thứ Bảy, 07/11' });
    expect(card(r, 'biggest_day')!.line).toContain('gấp 4 lần');
    expect(r.share.biggest_day_ratio).toBe(4);
  });

  it('chi đều các ngày: hiện số tiền, không nói "gấp"', () => {
    const r = buildWrapped(input({ txns: [tx('food', 100_000, '2026-11-02'), tx('food', 100_000, '2026-11-03')] }));
    expect(card(r, 'biggest_day')!.line).not.toContain('gấp');
    expect(card(r, 'biggest_day')!.value).toBe('100.000đ');
  });

  it('đếm tái phân bổ của đúng tháng', () => {
    const r = buildWrapped(input({ txns, reallocations: [realloc('2026-11', 150_000), realloc('2026-11', 50_000), realloc('2026-10', 999_000)] }));
    expect(card(r, 'reallocations')).toMatchObject({ value: '2 lần', detail: 'Đã chuyển 200.000đ' });
    expect(buildWrapped(input({ txns })).cards.find((c) => c.kind === 'reallocations')!.value).toBe('0 lần');
  });

  it('so với tháng trước: % đổi tổng chi linh hoạt và danh mục giảm nhiều nhất', () => {
    const r = buildWrapped(input({ txns }));
    // 1.000.000 vs 1.400.000 → −29%; Mua sắm 800k → 500k giảm 38%, Ăn uống 600k → 500k giảm 17%
    expect(card(r, 'vs_prev')).toMatchObject({ value: '-29%', title: 'So với tháng 10' });
    expect(card(r, 'vs_prev')!.line).toBe('Chi tiêu hằng ngày (không tính hóa đơn cố định) giảm 29% so với tháng 10. Trong đó Mua sắm giảm nhiều nhất: 38%.');
    expect(r.share.change_pct).toBe(-29);
  });

  it('tháng trước trống: không có thẻ so sánh, change_pct = null', () => {
    const r = buildWrapped(input({ txns: txns.filter((t) => t.date.startsWith('2026-11')) }));
    expect(card(r, 'vs_prev')).toBeUndefined();
    expect(r.share.change_pct).toBeNull();
  });

  it('ảnh chia sẻ không có số tiền hay tên merchant', () => {
    const r = buildWrapped(input({ txns, reallocations: [realloc('2026-11', 150_000)] }));
    const s = JSON.stringify(r.share);
    expect(s).not.toMatch(/đ|Quán/);
    expect(Object.values(r.share).every((v) => v === null || typeof v !== 'number' || Math.abs(v) < 10_000)).toBe(true);
  });
});

describe('API /api/wrapped', () => {
  let app: ReturnType<typeof createApp>['app'];
  const H = { 'x-demo-user': 'demo1' };
  const current = currentMonthVN();
  beforeEach(() => {
    app = createApp({ cfg: loadConfig() }).app;
  });

  it('mặc định là tháng trước; seed có đủ ngày nên có thẻ', async () => {
    const r = await request(app).get('/api/wrapped').set(H).expect(200);
    expect(r.body).toMatchObject({ month: previousMonth(current), available: true, reason: null });
    expect(r.body.active_days).toBeGreaterThanOrEqual(10);
    expect(r.body.cards.map((c: { kind: string }) => c.kind)).toEqual(expect.arrayContaining(['top_category', 'biggest_day', 'reallocations', 'longest_streak']));
    for (const c of r.body.cards) expect(c.line).not.toMatch(/—/);
  });

  it('tháng hiện tại: chưa kết thúc', async () => {
    const r = await request(app).get(`/api/wrapped?month=${current}`).set(H).expect(200);
    expect(r.body).toMatchObject({ available: false, reason: 'not_ended', cards: [], share: null });
  });

  it('tháng ít dữ liệu: too_few_days', async () => {
    const r = await request(app).get(`/api/wrapped?month=${addMonths(current, -6)}`).set(H).expect(200);
    expect(r.body).toMatchObject({ available: false, reason: 'too_few_days' });
  });

  it('tháng tương lai, quá 12 tháng hoặc sai định dạng: 400', async () => {
    await request(app).get(`/api/wrapped?month=${addMonths(current, 1)}`).set(H).expect(400);
    await request(app).get(`/api/wrapped?month=${addMonths(current, -13)}`).set(H).expect(400);
    await request(app).get('/api/wrapped?month=2026-1').set(H).expect(400);
  });

  it('cần đăng nhập', async () => {
    await request(app).get('/api/wrapped').expect(401);
  });
});
