import { describe, expect, it } from 'vitest';
import type { CategoryBudgetView } from '@app/shared';
import { evaluateAlert, suggestReallocation } from '../src/services/reallocation';
import { statusOf } from '../src/services/budget';

const v = (key: string, label: string, priority: 1 | 2 | 3, limit: number, spent: number): CategoryBudgetView => ({
  key: key as never,
  label,
  icon: 'x',
  priority,
  limit,
  spent,
  remaining: limit - spent,
  pct: spent / limit,
  status: statusOf(spent, limit),
  hasAlert: false,
});

describe('statusOf (US-01 rule 2)', () => {
  it.each([
    [1_390_000, 'green'],
    [1_400_000, 'warning'],
    [1_799_000, 'warning'],
    [1_800_000, 'danger'],
    [2_000_000, 'danger'],
    [2_150_000, 'over'],
  ])('spent %d / 2.000.000 → %s', (spent, status) => {
    expect(statusOf(spent, 2_000_000)).toBe(status);
  });
  it('không có limit → none', () => expect(statusOf(100, null)).toBe('none'));
});

describe('suggestReallocation (US-03)', () => {
  // AC scenario 2: Ăn uống vượt 150k; Giải trí P1 dư 400k; Mua sắm P1 dư 250k; Di chuyển P3 dư 500k
  const views = [
    v('food', 'Ăn uống', 2, 2_000_000, 2_150_000),
    v('entertainment', 'Giải trí', 1, 500_000, 100_000),
    v('shopping', 'Mua sắm', 1, 1_500_000, 1_250_000),
    v('transport', 'Di chuyển', 3, 800_000, 300_000),
  ];

  it('xếp theo ưu tiên thấp trước, dư nhiều trước; loại ưu tiên Cao', () => {
    const r = suggestReallocation(views, 'food');
    expect(r.excess).toBe(150_000);
    expect(r.suggestions.map((s) => s.fromCategory)).toEqual(['entertainment', 'shopping']);
    expect(r.suggestions.every((s) => s.transferAmount === 150_000)).toBe(true);
  });

  it('transfer = min(remaining, excess)', () => {
    const small = [v('food', 'Ăn uống', 2, 2_000_000, 2_150_000), v('other', 'Khác', 2, 300_000, 250_000)];
    const r = suggestReallocation(small, 'food');
    expect(r.suggestions[0]?.transferAmount).toBe(50_000);
    expect(r.suggestions[0]?.fromRemainingAfter).toBe(0);
  });

  it('chỉ còn nguồn ưu tiên Cao thì vẫn gợi ý', () => {
    const r = suggestReallocation([views[0]!, views[3]!], 'food');
    expect(r.suggestions.map((s) => s.fromCategory)).toEqual(['transport']);
  });

  it('không còn nguồn nào → noSource (AC scenario 4)', () => {
    const r = suggestReallocation([views[0]!, v('other', 'Khác', 1, 300_000, 400_000)], 'food');
    expect(r.noSource).toBe(true);
  });

  it('chưa vượt thì không gợi ý', () => {
    const r = suggestReallocation([v('food', 'Ăn uống', 2, 2_000_000, 1_820_000), views[1]!], 'food');
    expect(r.excess).toBe(0);
    expect(r.suggestions).toEqual([]);
  });
});

describe('evaluateAlert (US-03 rule 1, 2, 7)', () => {
  it('≥90% → near, message đúng spec', () => {
    const hit = evaluateAlert(v('food', 'Ăn uống', 2, 2_000_000, 1_820_000), '2026-11', []);
    expect(hit?.alert.level).toBe('near');
    expect(hit?.alert.message).toBe('Ngân sách Ăn uống còn lại 180.000đ');
  });
  it('vượt → over, excess', () => {
    const hit = evaluateAlert(v('food', 'Ăn uống', 2, 2_000_000, 2_150_000), '2026-11', []);
    expect(hit?.alert).toMatchObject({ level: 'over', excess: 150_000 });
  });
  it('không báo lặp cùng mức + cùng limit; limit đổi thì báo lại', () => {
    const prev = [{ userId: 'u', month: '2026-11', category: 'food' as const, level: 'over' as const, limitSnapshot: 2_000_000, status: 'dismissed' as const, createdAt: '' }];
    expect(evaluateAlert(v('food', 'Ăn uống', 2, 2_000_000, 2_200_000), '2026-11', prev)).toBeNull();
    expect(evaluateAlert(v('food', 'Ăn uống', 2, 2_100_000, 2_200_000), '2026-11', prev)).not.toBeNull();
  });
});
