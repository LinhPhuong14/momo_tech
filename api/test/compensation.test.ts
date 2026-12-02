import { compensationPlan } from '@app/shared';
import { describe, expect, it } from 'vitest';

// Luật bù phần vượt dùng chung (Linh 02/12, luật của trợ lý mua sắm)
describe('compensationPlan', () => {
  it('lấy mục dự phòng (ưu tiên 1) trước, dù mục khác dư nhiều hơn', () => {
    const p = compensationPlan([
      { label: 'Mua sắm', key: 'shopping', limit: 1_000_000, projected: 1_300_000, priority: 2 },
      { label: 'Giải trí', key: 'entertainment', limit: 1_000_000, projected: 800_000, priority: 1 },
      { label: 'Di chuyển', key: 'transport', limit: 2_000_000, projected: 1_000_000, priority: 2 },
    ]);
    expect(p.over).toEqual([{ label: 'Mua sắm', amount: 300_000 }]);
    expect(p.cuts).toEqual([
      { label: 'Giải trí', key: 'entertainment', amount: 200_000 },
      { label: 'Di chuyển', key: 'transport', amount: 100_000 },
    ]);
    expect(p.shortfall).toBe(0);
  });
  it('mục ưu tiên cao (3) chỉ dùng khi không còn nguồn khác', () => {
    const cats = [
      { label: 'Mua sắm', key: 'shopping', limit: 1_000_000, projected: 1_200_000, priority: 2 as const },
      { label: 'Ăn uống', key: 'food', limit: 3_000_000, projected: 2_000_000, priority: 3 as const },
      { label: 'Giải trí', key: 'entertainment', limit: 500_000, projected: 450_000, priority: 2 as const },
    ];
    expect(compensationPlan(cats).cuts).toEqual([{ label: 'Giải trí', key: 'entertainment', amount: 50_000 }]);
    expect(compensationPlan(cats).shortfall).toBe(150_000);
    expect(compensationPlan(cats.filter((c) => c.key !== 'entertainment')).cuts).toEqual([{ label: 'Ăn uống', key: 'food', amount: 200_000 }]);
  });
  it('chỉ lấy phần dư sau dự báo (đã chừa cho các ngày còn lại), làm tròn 1.000đ, bỏ hóa đơn cố định', () => {
    const p = compensationPlan([
      { label: 'Mua sắm', key: 'shopping', limit: 1_000_000, projected: 1_100_400 },
      { label: 'Hóa đơn', key: 'bills', limit: 2_000_000, projected: 1_000_000, priority: 1 },
      { label: 'Giải trí', key: 'entertainment', limit: 500_000, projected: 469_500 },
    ]);
    expect(p.over[0]!.amount).toBe(101_000);
    expect(p.cuts).toEqual([{ label: 'Giải trí', key: 'entertainment', amount: 30_000 }]);
    expect(p.shortfall).toBe(71_000);
  });
  it('single: một mục bớt được trọn phần vượt, không có thì không bớt', () => {
    const cats = [
      { label: 'Mua sắm', key: 'shopping', limit: 1_000_000, projected: 1_300_000 },
      { label: 'Giải trí', key: 'entertainment', limit: 1_000_000, projected: 800_000, priority: 1 as const },
      { label: 'Di chuyển', key: 'transport', limit: 2_000_000, projected: 1_000_000 },
    ];
    expect(compensationPlan(cats, { single: true }).cuts).toEqual([{ label: 'Di chuyển', key: 'transport', amount: 300_000 }]);
    expect(compensationPlan(cats.slice(0, 2), { single: true })).toMatchObject({ cuts: [], shortfall: 300_000 });
  });
  it('không vượt thì không bớt gì', () => {
    expect(compensationPlan([{ label: 'Ăn uống', limit: 1_000_000, projected: 900_000 }])).toEqual({ over: [], cuts: [], shortfall: 0 });
  });
});
