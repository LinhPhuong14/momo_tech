import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { runTool } from '../src/agent/tools';
import { createApp } from '../src/app';
import type { FinanceContext } from '../src/chat/context';
import { dishOf, mealPlanReply, planDaysOf } from '../src/chat/mealPlanReply';
import { loadConfig } from '../src/config';
import { extractMoneyAmounts } from '../src/lib/money';
import { normalizeVN } from '../src/lib/text';
import { comboFamily, planHomeMeals, planMeals, slotPins } from '../src/services/mealPlan';

// Phần "Chưa làm" của kế hoạch ăn uống (DECISIONS 01/12): món đúng bữa, tự nấu, nhiều ngày.

function foodCtx(perDayLeft: number): FinanceContext {
  return {
    today: '2026-12-02',
    daysLeft: 10,
    categories: [{ key: 'food', label: 'Ăn uống', limit: 3_000_000, spent: 0, remaining: perDayLeft * 10, perDayLeft, pct: 0, priority: 'medium' }],
  } as unknown as FinanceContext;
}

/** Mọi số tiền trong câu trả lời đều do code tính (number guard của agent). */
const guarded = (r: { reply: string; amounts: number[] }) => {
  for (const x of extractMoneyAmounts(r.reply)) expect(r.amounts).toContain(x);
};

describe('món chỉ định cho từng bữa ("sáng ăn phở")', () => {
  const pins = (t: string) => Object.fromEntries(Object.entries(slotPins(t)).map(([k, v]) => [k, [...v!]]));

  it.each([
    ['Lên kế hoạch ăn uống hôm nay, sáng ăn phở', { breakfast: ['pho_bo'] }],
    ['sáng ăn phở, trưa cơm tấm, tối bún chả nhé', { breakfast: ['pho_bo'], lunch: ['com_tam'], dinner: ['bun_cha'] }],
    ['bữa tối muốn ăn bún chả', { dinner: ['bun_cha'] }],
    ['sang an banh mi trua an com ga', { breakfast: ['banh_mi'], lunch: ['com_ga'] }],
    // "tôi" (xưng hô) không phải "tối"
    ['thực đơn cho tôi, tôi muốn ăn phở', {}],
    ['Giúp mình sắp xếp bữa sáng, bữa trưa và bữa tối cho ngày mai nhé', {}],
  ])('%s', (text, want) => {
    expect(pins(text)).toEqual(want);
  });

  it('món nằm đúng bữa, kể cả món thường không thuộc bữa đó', () => {
    const r = planMeals({ budget: 200_000, text: 'sáng ăn phở, trưa cơm tấm, tối bún chả nhé' });
    expect(r.plan!.meals.map((m) => m.item.base)).toEqual(['pho_bo', 'com_tam', 'bun_cha']);
    expect(r.unpinned).toEqual([]);
    const odd = planMeals({ budget: 200_000, text: 'kế hoạch 3 bữa, sáng ăn cơm tấm' });
    expect(odd.plan!.meals[0]).toMatchObject({ slot: 'breakfast', item: { base: 'com_tam' } });
  });

  it('món chỉ định không vừa mức: vẫn có kế hoạch, câu trả lời nói rõ đã đổi món bữa đó', () => {
    const r = mealPlanReply(foodCtx(150_000), 'kế hoạch ăn uống hôm nay 70k, tối ăn sushi');
    expect(r.cards).toHaveLength(3);
    expect(r.cards[2]!.name.toLowerCase()).not.toContain('sushi');
    expect(r.reply).toContain('Món bạn chọn cho bữa tối chưa có quán vừa mức này nên mình chọn món khác.');
    guarded(r);
  });
});

describe('tự nấu: ba combo đi chợ', () => {
  it('vừa ngân sách, ba nhóm món khác nhau, bữa sáng là combo bữa sáng', () => {
    for (const budget of [150_000, 200_000, 250_000]) {
      const r = planHomeMeals({ budget });
      expect(r.plan!.total).toBeLessThanOrEqual(budget);
      expect(r.plan!.meals.map((m) => m.slot)).toEqual(['breakfast', 'lunch', 'dinner']);
      expect(new Set(r.plan!.meals.map((m) => comboFamily(m.combo.name))).size).toBe(3);
      expect(r.plan!.meals[0]!.combo.keywords).toContain('bua sang');
      expect(r.plan!.total).toBe(r.plan!.meals.reduce((s, m) => s + m.total, 0));
    }
  });

  it('không đủ: không có kế hoạch, báo ba combo rẻ nhất cần bao nhiêu', () => {
    const r = planHomeMeals({ budget: 50_000 });
    expect(r.plan).toBeNull();
    expect(r.cheapest).toBeGreaterThan(50_000);
  });

  it('đổi món khác: bỏ các combo vừa đưa nếu còn phương án', () => {
    const a = planHomeMeals({ budget: 150_000 });
    const b = planHomeMeals({ budget: 150_000, avoid: a.plan!.meals.map((m) => m.combo.name) });
    const before = new Set(a.plan!.meals.map((m) => comboFamily(m.combo.name)));
    expect(b.plan!.meals.filter((m) => before.has(comboFamily(m.combo.name))).length).toBeLessThan(3);
  });

  it('câu trả lời: thẻ combo có nhãn bữa, tên món không lặp chữ bữa, số do code tính', () => {
    const r = mealPlanReply(foodCtx(150_000), 'thực đơn tự nấu 3 bữa đi chợ 150k');
    expect(r.cards.map((c) => [c.type, c.meal])).toEqual([
      ['combo', 'Bữa sáng'],
      ['combo', 'Bữa trưa'],
      ['combo', 'Bữa tối'],
    ]);
    expect(r.reply).toMatch(/^Thực đơn tự nấu hôm nay: sáng .+, trưa .+, tối .+\. Đi chợ hết [\d.]+đ, vừa mức 150\.000đ\./);
    expect(r.reply).not.toMatch(/(trưa|tối) bữa/);
    guarded(r);
    // cả nhà nấu chung: không chia theo người
    const family = mealPlanReply(foodCtx(150_000), 'lên thực đơn tự nấu cả ngày cho nhà 3 người');
    expect(family.reply).toContain('cho cả nhà 3 người, vừa mức 150.000đ');
    expect(mealPlanReply(foodCtx(5_000), 'thực đơn tự nấu hôm nay').reply).toMatch(/chưa đủ cho 3 bữa tự nấu: 3 gói đi chợ rẻ nhất cũng cần [\d.]+đ/);
  });

  it('tên món của combo mẫu', () => {
    expect(dishOf('Combo trứng cà chua (2 món)')).toBe('trứng cà chua');
    expect(dishOf('Combo bữa tối tiết kiệm (3 món)')).toBe('món tiết kiệm');
    expect(dishOf('Combo ăn sáng nhanh (4 món)')).toBe('món nhanh');
    expect(dishOf('Combo rau củ bữa tối 2 người')).toBe('rau củ 2 người');
    // tên mới ghi số người ăn "(N người)"
    expect(dishOf('Combo trứng cà chua (2 người)')).toBe('trứng cà chua');
    expect(dishOf('Combo ăn sáng nhanh (2 người)')).toBe('món nhanh');
    expect(comboFamily('Combo thịt kho trứng (3 người)')).toBe(comboFamily('Combo thịt kho trứng (2 người)'));
  });
});

describe('kế hoạch nhiều ngày, mỗi ngày một thực đơn', () => {
  const span = (days: number) => ({ days, label: `${days} ngày` });
  it.each([
    ['ke hoach an uong 3 ngay', null, 3],
    ['thuc don ba ngay toi', null, 3],
    ['thuc don 10 ngay', null, 7],
    ['len thuc don 3 ngay moi ngay 150k', null, 3],
    ['ke hoach an uong mot tuan', null, 7],
    ['thuc don ca tuan', span(5), 5],
    ['ke hoach an uong hom nay', span(5), 1],
    ['thuc don ngay mai', null, 1],
    ['ke hoach an uong ca ngay', null, 1],
  ] as const)('%s → %d ngày', (n, s, want) => {
    expect(planDaysOf(n, s)).toBe(want);
  });

  it('gọi món: N ngày × 3 thẻ có nhãn ngày, ngày sau khác ngày trước, tổng do code tính', () => {
    const r = mealPlanReply(foodCtx(100_000), 'kế hoạch ăn uống 3 ngày với 450k');
    expect(r.cards.map((c) => c.meal)).toEqual(['Ngày 1 · Sáng', 'Ngày 1 · Trưa', 'Ngày 1 · Tối', 'Ngày 2 · Sáng', 'Ngày 2 · Trưa', 'Ngày 2 · Tối', 'Ngày 3 · Sáng', 'Ngày 3 · Trưa', 'Ngày 3 · Tối']);
    const day = (d: number) => r.cards.slice(d * 3, d * 3 + 3).map((c) => c.id);
    expect(day(1)).not.toEqual(day(0));
    expect(day(2)).not.toEqual(day(1));
    expect(r.reply).toMatch(/Kế hoạch 3 ngày từ hôm nay, mỗi ngày một thực đơn: Ngày 1: sáng .+ Ngày 2: .+ Ngày 3: .+ Tổng tối đa cả 3 ngày [\d.]+đ, ngày nào cũng không quá 150\.000đ\./);
    guarded(r);
  });

  it('cả tuần: không lặp nguyên một ngày cũ', () => {
    const r = mealPlanReply(foodCtx(150_000), 'kế hoạch ăn uống 7 ngày');
    expect(r.cards).toHaveLength(21);
    const days = Array.from({ length: 7 }, (_, d) => r.cards.slice(d * 3, d * 3 + 3).map((c) => c.id).join());
    expect(new Set(days).size).toBe(7);
    guarded(r);
  });

  it('tự nấu nhiều ngày: thẻ chỉ của ngày 1, các ngày liền nhau khác nhau', () => {
    const r = mealPlanReply(foodCtx(150_000), 'thực đơn tự nấu 3 ngày 450k');
    expect(r.cards.map((c) => c.meal)).toEqual(['Ngày 1 · Sáng', 'Ngày 1 · Trưa', 'Ngày 1 · Tối']);
    const lines = [...r.reply.matchAll(/Ngày \d: ([^.]+)\./g)].map((m) => m[1]);
    expect(lines).toHaveLength(3);
    expect(lines[1]).not.toBe(lines[0]);
    expect(lines[2]).not.toBe(lines[1]);
    expect(r.reply).toContain('Thẻ bên dưới là đồ đi chợ của ngày 1.');
    guarded(r);
  });
});

describe('agent và API', () => {
  it('plan_meals nhận plan_days và cook', async () => {
    const env = { ctx: foodCtx(150_000), userMessage: 'lên giúp mình thực đơn nhé' } as never;
    const multi = await runTool('plan_meals', { budget: 450_000, days: 3, plan_days: 3 }, env);
    expect(multi.final!.cards).toHaveLength(9);
    const home = await runTool('plan_meals', { budget: 150_000, cook: true }, env);
    expect(home.final!.cards!.every((c) => c.type === 'combo')).toBe(true);
    expect((await runTool('plan_meals', { plan_days: 30 }, env)).ok).toBe(false);
  });

  it('/api/chat: "thực đơn tự nấu 3 bữa 150k" → ba thẻ combo theo bữa, không gọi LLM', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/auth/demo-login').send({ account: 'demo2' }).expect(200);
    const r = await request(app)
      .post('/api/chat')
      .set({ Authorization: `Bearer ${login.body.token}` })
      .send({ message: 'thực đơn tự nấu 3 bữa 150k', session_id: 'meal-home' })
      .expect(200);
    expect(r.body.intent).toBe('recommendation_query');
    expect(r.body.recommendation_cards.map((c: { type: string; meal: string }) => `${c.type}:${c.meal}`)).toEqual(['combo:Bữa sáng', 'combo:Bữa trưa', 'combo:Bữa tối']);
    expect(normalizeVN(r.body.reply)).toContain('thuc don tu nau hom nay');
  });
});
