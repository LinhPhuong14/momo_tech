import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS, runTool } from '../src/agent/tools';
import { routeMessage } from '../src/agent/router';
import { selectTools } from '../src/agent/toolSelect';
import { createApp } from '../src/app';
import { isMealPlanAsk, mealPlanReply, mentionsMealPlan } from '../src/chat/mealPlanReply';
import type { FinanceContext } from '../src/chat/context';
import { loadConfig } from '../src/config';
import { extractMoneyAmounts } from '../src/lib/money';
import { planMeals } from '../src/services/mealPlan';
import { itemById } from '../src/services/catalogSearch';

// Lỗi UAT 01/12: "lên kế hoạch ăn uống một ngày" chỉ nhận được gợi ý một món thay vì kế hoạch ba bữa.

function foodCtx(perDayLeft: number | null, remaining: number | null = perDayLeft === null ? null : perDayLeft * 10): FinanceContext {
  return {
    today: '2026-12-01',
    daysLeft: 10,
    categories: [{ key: 'food', label: 'Ăn uống', limit: remaining === null ? null : 3_000_000, spent: 0, remaining, perDayLeft, pct: 0, priority: 'medium' }],
  } as unknown as FinanceContext;
}

describe('planMeals: ba bữa vừa ngân sách ngày', () => {
  it('đủ tiền: sáng, trưa, tối theo thứ tự, không trùng món, tổng giá tối đa ≤ ngân sách', () => {
    for (const budget of [120_000, 150_000, 200_000, 300_000]) {
      const r = planMeals({ budget });
      expect(r.fit).toBe('within');
      const p = r.plan!;
      expect(p.meals.map((m) => m.slot)).toEqual(['breakfast', 'lunch', 'dinner']);
      expect(new Set(p.meals.map((m) => m.item.base)).size).toBe(3);
      expect(p.total).toBe(p.meals.reduce((s, m) => s + m.item.price.max, 0));
      expect(p.total).toBeLessThanOrEqual(budget);
      // dùng gần hết mức, không chọn toàn món rẻ nhất
      expect(p.total).toBeGreaterThan(budget * 0.85);
      for (const m of p.meals) expect(m.item.availability.in_stock).toBe(true);
    }
  });

  it('tất định: cùng câu hỏi ra cùng kế hoạch', () => {
    const ids = () => planMeals({ budget: 150_000 }).plan!.meals.map((m) => m.item.id);
    expect(ids()).toEqual(ids());
  });

  it('sát ngân sách: chọn quán giá thấp thì vừa (tổng giá thấp ≤ mức), tổng tối đa vượt', () => {
    const r = planMeals({ budget: 64_000 });
    expect(r.fit).toBe('tight');
    expect(r.plan!.totalMin).toBeLessThanOrEqual(64_000);
    expect(r.plan!.total).toBeGreaterThan(64_000);
  });

  it('quá thấp: không đưa món, báo ba bữa rẻ nhất cần bao nhiêu', () => {
    for (const budget of [0, 7_000, 50_000]) {
      const r = planMeals({ budget });
      expect(r.fit).toBe('none');
      expect(r.plan).toBeNull();
      expect(r.cheapest!.totalMin).toBeGreaterThan(budget);
    }
  });

  it('không ăn cay, món người dùng thích, đổi món khác', () => {
    expect(planMeals({ budget: 200_000, text: 'không ăn cay' }).plan!.meals.every((m) => m.item.attributes.spicy !== true)).toBe(true);
    expect(planMeals({ budget: 200_000, notSpicy: true }).plan!.meals.every((m) => m.item.attributes.spicy !== true)).toBe(true);
    expect(planMeals({ budget: 150_000, text: 'mình thích bún chả' }).plan!.meals.some((m) => m.item.base === 'bun_cha')).toBe(true);
    const first = planMeals({ budget: 150_000 }).plan!;
    const next = planMeals({ budget: 150_000, avoid: first.meals.map((m) => m.item.name) }).plan!;
    const old = new Set(first.meals.map((m) => m.item.base));
    expect(next.meals.some((m) => old.has(m.item.base))).toBe(false);
  });
});

describe('nhận ra câu xin kế hoạch ăn uống', () => {
  const asks = [
    'Lên kế hoạch ăn uống một ngày cho tôi',
    'lên kế hoạch ăn uống 1 ngày',
    'len ke hoach an uong hom nay',
    'Lập thực đơn 3 bữa hôm nay với 150k',
    'Gợi ý thực đơn ăn uống cả ngày hôm nay',
    'Giúp mình sắp xếp bữa sáng, bữa trưa và bữa tối cho ngày mai nhé',
    'Cả ngày mai nên ăn gì với 120k?',
    'sáng trưa tối ăn gì cho đủ 100k',
    'Lập kế hoạch cho các bữa ăn ngày mai',
    'meal plan hôm nay 200k',
    '3 bữa hôm nay ăn gì',
    'Mai mình muốn ăn ba bữa đàng hoàng mà không lố ngân sách, tính giúp',
    'thực đơn tự nấu 3 bữa đi chợ 100k',
    'lên kế hoạch ăn uống 3 ngày',
    'thực đơn cả tuần cho mình',
  ];
  const others = [
    'Hôm nay ăn gì với 150k?',
    'ăn trưa 50k ăn gì',
    'bữa sáng 30k, trưa 50k, tối 60k',
    'ăn uống cả ngày hết 200k',
    'Hôm qua 3 bữa ăn hết bao nhiêu?',
    'Kế hoạch tiết kiệm tiền ăn uống tháng này',
    'Mỗi ngày còn được tiêu bao nhiêu cho ăn uống?',
    'Ăn uống cả ngày hôm qua chi bao nhiêu',
    'hôm qua muốn ăn 3 bữa mà không đủ tiền',
  ];
  it.each(asks)('kế hoạch: %s', (m) => {
    expect(isMealPlanAsk(m)).toBe(true);
    expect(routeMessage(m, [])).toBe('meal_plan');
  });
  it.each(others)('không phải: %s', (m) => {
    expect(isMealPlanAsk(m)).toBe(false);
    expect(routeMessage(m, [])).not.toBe('meal_plan');
  });
  it('đường dự phòng: câu đã được xếp là gợi ý ăn uống mà nhắc kế hoạch / nhiều bữa', () => {
    expect(mentionsMealPlan('tính giúp mình kế hoạch cho mai')).toBe(true);
    expect(mentionsMealPlan('ăn sao cho đủ 3 bữa')).toBe(true);
    expect(mentionsMealPlan('Hôm nay ăn gì với 150k?')).toBe(false);
    expect(mentionsMealPlan('hôm qua 3 bữa ăn hết bao nhiêu')).toBe(false);
  });
});

describe('mealPlanReply: câu trả lời và thẻ từng bữa', () => {
  const sumPrices = (ids: string[]) => ids.reduce((s, id) => s + itemById(id)!.price.max, 0);

  it('nêu số tiền: ba thẻ có nhãn bữa, câu trả lời nêu cả ba bữa và tổng', () => {
    const r = mealPlanReply(foodCtx(64_000), 'Lên kế hoạch ăn uống một ngày cho tôi với 200k');
    expect(r.cards.map((c) => c.meal)).toEqual(['Bữa sáng', 'Bữa trưa', 'Bữa tối']);
    expect(r.reply).toMatch(/sáng .+, trưa .+, tối .+\. Tổng tối đa [\d.]+đ, vừa mức 200\.000đ\./);
    expect(sumPrices(r.cards.map((c) => c.id))).toBeLessThanOrEqual(200_000);
    // mọi số trong câu trả lời đều do code tính (number guard)
    for (const x of extractMoneyAmounts(r.reply)) expect(r.amounts).toContain(x);
  });

  it('không nêu số: lấy phần còn lại mỗi ngày của Ăn uống', () => {
    const r = mealPlanReply(foodCtx(150_000), 'Lên kế hoạch ăn uống một ngày cho tôi');
    expect(r.reply).toMatch(/^Ăn uống còn 150\.000đ cho hôm nay\. Kế hoạch 3 bữa hôm nay: sáng /);
    expect(r.cards).toHaveLength(3);
  });

  it('tiền cho nhiều ngày, nhiều người: chia trước khi lên kế hoạch', () => {
    const week = mealPlanReply(foodCtx(100_000), 'kế hoạch ăn uống 3 ngày với 450k');
    expect(week.reply).toMatch(/^450\.000đ 3 ngày là 150\.000đ mỗi ngày\. Kế hoạch 3 ngày từ hôm nay/);
    const two = mealPlanReply(foodCtx(100_000), 'thực đơn cả ngày cho 2 người 300k');
    expect(two.reply).toContain('Chia cho 2 người là 150.000đ mỗi người.');
    expect(two.cards).toHaveLength(3);
  });

  it('sát ngân sách: vẫn ba bữa, nói rõ tổng là một khoảng', () => {
    const r = mealPlanReply(foodCtx(64_000), 'Lên kế hoạch ăn uống một ngày cho tôi');
    expect(r.cards).toHaveLength(3);
    expect(r.reply).toMatch(/chỉ đủ 3 bữa gọi món nếu chọn quán giá thấp.+tổng từ [\d.]+đ đến [\d.]+đ tuỳ quán/);
    for (const x of extractMoneyAmounts(r.reply)) expect(r.amounts).toContain(x);
  });

  it('không đủ hoặc đã hết ngân sách: không đưa thẻ, gợi ý tự nấu hoặc chuyển tiền', () => {
    const low = mealPlanReply(foodCtx(7_000), 'Lên kế hoạch ăn uống một ngày cho tôi');
    expect(low.cards).toHaveLength(0);
    expect(low.reply).toMatch(/^Ăn uống chỉ còn 7\.000đ cho hôm nay, chưa đủ cho 3 bữa gọi món: 3 bữa rẻ nhất cũng cần [\d.]+đ\./);
    const out = mealPlanReply(foodCtx(0, -50_000), 'Lên kế hoạch ăn uống một ngày cho tôi');
    expect(out.cards).toHaveLength(0);
    expect(out.reply).toContain('đã hết ngân sách');
  });

  it('chưa đặt hạn mức Ăn uống: kế hoạch ở mức vừa phải', () => {
    const r = mealPlanReply(foodCtx(null), 'Lên kế hoạch ăn uống một ngày cho tôi');
    expect(r.reply).toMatch(/^Ăn uống chưa đặt ngân sách/);
    expect(r.cards).toHaveLength(3);
  });
});

describe('agent: tool plan_meals', () => {
  it('có trong bộ tool, tự trả lời bằng kế hoạch ba bữa; đổi món giữ ngân sách và bỏ món cũ', async () => {
    expect(AGENT_TOOLS.some((t) => t.name === 'plan_meals')).toBe(true);
    const env = { ctx: foodCtx(64_000), userMessage: 'đổi món khác đi' } as never;
    const a = await runTool('plan_meals', { budget: 150_000 }, env);
    expect(a.ok).toBe(true);
    expect(a.final!.cards).toHaveLength(3);
    expect(a.final!.reply).toContain('vừa mức 150.000đ');
    const names = a.final!.cards!.map((c) => c.name);
    const b = await runTool('plan_meals', { budget: 150_000, exclude: names }, env);
    expect(b.final!.cards!.some((c) => names.includes(c.name))).toBe(false);
    expect((await runTool('plan_meals', { budget: 150_000, user_id: 'x' }, env)).ok).toBe(false);
  });

  it('bộ chọn tool gửi plan_meals cho câu xin kế hoạch và lượt đổi món nối tiếp', () => {
    const names = (m: string, history: { role: 'user' | 'assistant'; content: string }[] = []) => selectTools(m, history, AGENT_TOOLS).tools.map((t) => t.name);
    expect(names('Mai mình muốn ăn ba bữa đàng hoàng mà không lố ngân sách')).toContain('plan_meals');
    const history = [
      { role: 'user' as const, content: 'Lên kế hoạch ăn uống hôm nay với 150k' },
      { role: 'assistant' as const, content: 'Kế hoạch 3 bữa hôm nay: sáng Bánh mì thịt nướng, trưa Mì Quảng gà, tối Cơm tấm.' },
    ];
    expect(names('đổi món khác đi', history)).toContain('plan_meals');
    expect(names('không ăn cay được, đổi giúp', [{ role: 'user', content: 'cho mình xem kế hoạch với 200k nhé' }])).toContain('plan_meals');
  });
});

describe('API: /api/chat trả kế hoạch ba bữa', () => {
  it('"Lên kế hoạch ăn uống một ngày cho tôi với 200k" → 3 thẻ sáng, trưa, tối, không gọi LLM', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/auth/demo-login').send({ account: 'demo2' }).expect(200);
    const r = await request(app)
      .post('/api/chat')
      .set({ Authorization: `Bearer ${login.body.token}` })
      .send({ message: 'Lên kế hoạch ăn uống một ngày cho tôi với 200k', session_id: 'meal1' })
      .expect(200);
    expect(r.body.intent).toBe('recommendation_query');
    expect(r.body.recommendation_cards.map((c: { meal: string }) => c.meal)).toEqual(['Bữa sáng', 'Bữa trưa', 'Bữa tối']);
    expect(r.body.reply).toContain('Kế hoạch 3 bữa');
  });
});
