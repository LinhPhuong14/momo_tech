import { describe, expect, it } from 'vitest';
import { installmentSchedule } from '../src/services/installment';
import { detectInstallmentAsk } from '../src/chat/installmentReply';
import { cycleOf } from '../src/lib/time';

describe('installmentSchedule', () => {
  const cycle = cycleOf(15);
  it('chia đều, kỳ đầu là đầu kỳ ngân sách sau', () => {
    const p = installmentSchedule(18_000_000, 6, '2026-12-02', cycle);
    expect(p).toHaveLength(6);
    expect(p[0]).toEqual({ index: 1, due: '2026-12-15', amount: 3_000_000 });
    expect(p[5]!.due).toBe('2027-05-15');
  });
  it('phần lẻ dồn vào kỳ đầu, tổng đúng bằng giá', () => {
    const p = installmentSchedule(800_000, 3, '2026-12-20', cycle);
    expect(p.map((x) => x.amount)).toEqual([268_000, 266_000, 266_000]);
    expect(p.reduce((s, x) => s + x.amount, 0)).toBe(800_000);
    expect(p[0]!.due).toBe('2027-01-15');
  });
  it('lương cuối tháng: kỳ trả rơi vào ngày cuối tháng ngắn', () => {
    const p = installmentSchedule(3_000_000, 3, '2026-12-31', cycleOf(31));
    expect(p.map((x) => x.due)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
  });
  it('biên: số kỳ ngoài 2..24, tổng không hợp lệ', () => {
    expect(() => installmentSchedule(1_000_000, 1, '2026-12-02', cycle)).toThrow();
    expect(() => installmentSchedule(1_000_000, 25, '2026-12-02', cycle)).toThrow();
    expect(() => installmentSchedule(0, 3, '2026-12-02', cycle)).toThrow();
    expect(() => installmentSchedule(2_000, 3, '2026-12-02', cycle)).toThrow();
  });
});

describe('detectInstallmentAsk', () => {
  it.each([
    ['nếu mua iPhone 18 triệu trả góp 6 tháng thì sao', 18_000_000, 6],
    ['mua laptop 15tr trả góp được không', 15_000_000, null],
    ['mua giày 800k trả sau 3 kỳ', 800_000, 3],
    ['trả góp 9tr mười hai tháng', 9_000_000, 12],
  ])('%s', (m, total, months) => {
    expect(detectInstallmentAsk(m)).toMatchObject({ total, months });
  });
  it('số tháng ngoài 2..24: hỏi lại', () => {
    expect(detectInstallmentAsk('trả góp 18 triệu 30 tháng')).toMatchObject({ total: 18_000_000, months: null, badMonths: true });
  });
  it.each(['cà phê 35k', 'trả góp thì sao', 'tháng này còn bao nhiêu', 'đang trả góp điện thoại 1tr5 mỗi tháng, ghi giúp kỳ này'])('không phải: %s', (m) => {
    expect(detectInstallmentAsk(m)).toBeNull();
  });
});
