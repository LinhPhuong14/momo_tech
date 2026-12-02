import { describe, expect, it } from 'vitest';
import { moodOf, type MoodCategory } from '@app/shared';
import { statusOf } from '../src/services/budget';

const c = (key: string, label: string, limit: number, spent: number): MoodCategory => ({
  key: key as never,
  label,
  limit,
  spent,
  remaining: limit - spent,
  status: statusOf(spent, limit),
});

describe('moodOf: nét mặt nhân vật theo sức khỏe ngân sách', () => {
  it('seed demo1 (Ăn uống 88%, Hóa đơn 95,8%) → thảnh thơi: Hóa đơn là chi cố định', () => {
    const r = moodOf({
      categories: [c('bills', 'Hóa đơn & Tiện ích', 1_200_000, 1_150_000), c('food', 'Ăn uống', 2_000_000, 1_760_000)],
      totalLimit: 6_300_000,
      totalSpent: 4_900_000,
    });
    expect(r.mood).toBe('calm');
    // QC 01/12: không nói "Mọi thứ vẫn xanh" khi Ăn uống đã 88%; nét mặt vẫn thảnh thơi (Hóa đơn là chi cố định)
    expect(r.line).toBe('Ăn uống đã dùng 88%, còn 240.000đ. Vẫn ổn, chưa mục nào vượt ngân sách.');
  });

  it('biên 90%: Ăn uống 1.800.000/2.000.000 → lo lắng, nêu số còn lại', () => {
    const r = moodOf({ categories: [c('food', 'Ăn uống', 2_000_000, 1_800_000)] });
    expect(r.mood).toBe('worried');
    expect(r.focus?.key).toBe('food');
    expect(r.line).toContain('200.000đ');
  });

  it('89,9% vẫn thảnh thơi', () => {
    expect(moodOf({ categories: [c('food', 'Ăn uống', 2_000_000, 1_799_000)] }).mood).toBe('calm');
  });

  it('đúng bằng hạn mức (100%) → lo lắng, chưa hoảng', () => {
    const r = moodOf({ categories: [c('food', 'Ăn uống', 2_000_000, 2_000_000)] });
    expect(r.mood).toBe('worried');
    expect(r.line).toContain('0đ');
  });

  it('cảnh A: thêm 390k → vượt 150.000đ → hoảng', () => {
    const r = moodOf({ categories: [c('food', 'Ăn uống', 2_000_000, 2_150_000), c('shopping', 'Mua sắm', 1_500_000, 1_400_000)] });
    expect(r.mood).toBe('stressed');
    expect(r.line).toBe('Ăn uống đã vượt 150.000đ. Mình gỡ cùng nhau nhé!');
  });

  it('nhiều mục vượt → chọn mục vượt nhiều nhất, đếm phần còn lại', () => {
    const r = moodOf({
      categories: [c('food', 'Ăn uống', 2_000_000, 2_100_000), c('shopping', 'Mua sắm', 1_000_000, 1_300_000)],
    });
    expect(r.focus?.key).toBe('shopping');
    expect(r.line).toContain('(và 1 mục khác)');
  });

  it('Hóa đơn VƯỢT thì vẫn tính', () => {
    expect(moodOf({ categories: [c('bills', 'Hóa đơn & Tiện ích', 1_200_000, 1_250_000)] }).mood).toBe('stressed');
  });

  it('streak ≥ 3 → ăn mừng; nhưng vượt ngân sách thắng streak', () => {
    const green = [c('food', 'Ăn uống', 2_000_000, 500_000)];
    expect(moodOf({ categories: green, streakDays: 6 })).toMatchObject({ mood: 'celebrate' });
    expect(moodOf({ categories: green, streakDays: 2 }).mood).toBe('calm');
    expect(moodOf({ categories: green, streakDays: null }).mood).toBe('calm');
    // Thang mốc cá nhân hóa: người hay vượt ăn mừng từ mốc 2, người ít vượt từ mốc 7
    expect(moodOf({ categories: green, streakDays: 2, celebrateFrom: 2 }).mood).toBe('celebrate');
    expect(moodOf({ categories: green, streakDays: 6, celebrateFrom: 7 }).mood).toBe('calm');
    expect(moodOf({ categories: green, streakDays: 0, celebrateFrom: 0 }).mood).toBe('calm');
    const over = [c('food', 'Ăn uống', 2_000_000, 2_100_000)];
    expect(moodOf({ categories: over, streakDays: 6 }).mood).toBe('stressed');
  });

  it('chưa đặt ngân sách nào → thảnh thơi, mời đặt ngân sách, không chia cho 0', () => {
    const r = moodOf({
      categories: [{ key: 'food', label: 'Ăn uống', limit: null, spent: 100_000, remaining: null, status: 'none' }],
      totalLimit: 0,
      totalSpent: 100_000,
    });
    expect(r).toEqual({ mood: 'calm', focus: null, line: 'Chưa có ngân sách tháng này. Đặt ngân sách để mình canh giúp nhé!' });
  });

  it('có hạn mức nhưng thiếu tổng → câu xanh chung', () => {
    const r = moodOf({ categories: [{ key: 'food', label: 'Ăn uống', limit: 500_000, spent: 100_000, remaining: 400_000, status: 'green' }] });
    expect(r).toEqual({ mood: 'calm', focus: null, line: 'Mọi thứ vẫn xanh. Thong thả nhé!' });
  });
});

describe('isFixedCost', () => {
  it('chỉ Hóa đơn là chi cố định', async () => {
    const { isFixedCost } = await import('@app/shared');
    expect(isFixedCost('bills')).toBe(true);
    expect(isFixedCost('food')).toBe(false);
  });
});

describe('[QC 01/12] lời chào không trấn an sai', () => {
  const c = (key: string, label: string, limit: number, spent: number, status: 'green' | 'warning' | 'danger') =>
    ({ key: key as never, label, status, limit, spent, remaining: limit - spent });
  it('Hóa đơn 96% (chi cố định): vẫn bình thường nhưng nói rõ, không "Mọi thứ vẫn xanh"', () => {
    const r = moodOf({ categories: [c('bills', 'Hóa đơn & Tiện ích', 1_200_000, 1_150_000, 'danger'), c('food', 'Ăn uống', 2_000_000, 500_000, 'green')], totalLimit: 3_200_000, totalSpent: 1_650_000 });
    expect(r.mood).toBe('calm');
    expect(r.line).toContain('Hóa đơn & Tiện ích đã dùng 96% (chi cố định, bình thường)');
    expect(r.line).not.toContain('Mọi thứ vẫn xanh');
  });
  it('mục chi nhanh hơn nhịp kỳ (60% ở ngày 5/30) được nhắc', () => {
    const r = moodOf({ categories: [c('food', 'Ăn uống', 2_000_000, 1_200_000, 'green')], totalLimit: 2_000_000, totalSpent: 1_200_000, period: { dayIndex: 5, days: 30 } });
    expect(r.line).toContain('Ăn uống đã dùng 60% sau 5/30 ngày, còn 800.000đ');
  });
  it('mục warning (70%+) được nhắc; không có gì đáng lo thì vẫn "xanh"', () => {
    expect(moodOf({ categories: [c('food', 'Ăn uống', 1_000_000, 750_000, 'warning')], totalLimit: 1_000_000, totalSpent: 750_000 }).line).toContain('Ăn uống đã dùng 75%, còn 250.000đ');
    expect(moodOf({ categories: [c('food', 'Ăn uống', 1_000_000, 300_000, 'green')], totalLimit: 1_000_000, totalSpent: 300_000, period: { dayIndex: 15, days: 30 } }).line).toContain('Mọi thứ vẫn xanh');
  });
});
