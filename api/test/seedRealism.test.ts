import { describe, expect, it } from 'vitest';
import type { TransferLabelKey } from '@app/shared';
import { buildSeed } from '../src/data/seed';
import { addDays } from '../src/lib/time';

describe('seed demo1: kịch bản giống người thật', () => {
  const days: string[] = [];
  for (let d = '2026-11-01'; d <= '2027-01-31'; d = addDays(d, 3)) days.push(d);

  it('lương về đúng ngày lương của bản sao, kể cả 2 tháng cũ', () => {
    for (const today of days) {
      const seed = buildSeed('demo1', 'u_demo1_x', today, { midCycle: true });
      // Khoản thu mang nhãn thu (income_salary…) trong cột danh mục: so theo TransferLabelKey (chi hoặc thu)
      const pay = seed.transactions.filter((t) => t.isIncome && (t.category as TransferLabelKey) === 'income_salary');
      expect(pay.length, today).toBeGreaterThanOrEqual(3);
      for (const t of pay) expect(Number(t.date.slice(8, 10)), `${today} ${t.date}`).toBe(seed.payday);
    }
  });

  it('hoá đơn kỳ này rơi vào ngày cố định, tổng vẫn 1.150.000đ, không có ngày nào sau hôm nay', () => {
    for (const today of days) {
      const seed = buildSeed('demo1', 'u_demo1_x', today, { midCycle: true });
      const start = addDays(today, -17);
      const bills = seed.transactions.filter((t) => t.category === 'bills' && t.date >= start && t.date <= today && !t.description);
      expect(bills.reduce((s, t) => s + t.amount, 0), today).toBe(1_150_000);
      expect(bills.map((t) => t.merchant), today).toEqual(['EVN điện', 'Nước', 'Internet FPT', 'Điện thoại']);
      expect(bills.every((t) => t.date <= today)).toBe(true);
    }
  });

  it('tài khoản mẫu tĩnh đầu tháng: hoá đơn chưa tới ngày dồn về hôm nay, tổng không đổi', () => {
    const seed = buildSeed('demo1', 'u_demo1', '2026-12-02');
    const bills = seed.transactions.filter((t) => t.category === 'bills' && t.date >= '2026-12-01');
    expect(bills.reduce((s, t) => s + t.amount, 0)).toBe(1_150_000);
    expect(bills.every((t) => t.date <= '2026-12-02')).toBe(true);
  });
});
