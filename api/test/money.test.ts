import { describe, expect, it } from 'vitest';
import { extractMoneyAmounts, parseMoney } from '../src/lib/money';

describe('parseMoney', () => {
  it.each([
    ['ăn gì với 150k', 150_000],
    ['150 nghìn', 150_000],
    ['tầm 50 ngàn', 50_000],
    ['có 1tr2', 1_200_000],
    ['1tr5 thì sao', 1_500_000],
    ['1,5 triệu', 1_500_000],
    ['2 củ', 2_000_000],
    ['200.000đ', 200_000],
    ['200000 dong', 200_000],
    ['an gi voi 150', 150_000],
    ['1.234.567đ', 1_234_567],
  ])('%s → %d', (text, expected) => {
    expect(parseMoney(text)).toBe(expected);
  });

  it('không bắt năm, ngày, số người', () => {
    expect(parseMoney('tháng 11/2026')).toBeNull();
    expect(parseMoney('lẩu cho 2 người')).toBeNull();
    expect(parseMoney('còn 4 ngày')).toBeNull();
    expect(parseMoney('mua rau củ')).toBeNull();
  });

  it('bắt nhiều số theo thứ tự xuất hiện', () => {
    expect(extractMoneyAmounts('Đã chi 1.760.000đ / 2.000.000đ, còn 240k')).toEqual([1_760_000, 2_000_000, 240_000]);
  });
});
