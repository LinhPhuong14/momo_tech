import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS } from '../src/agent/tools';
import { createApp } from '../src/app';
import type { FinanceContext } from '../src/chat/context';
import { shoppingPlan } from '../src/chat/shoppingPlan';
import { loadConfig } from '../src/config';
import { cycleOf } from '../src/lib/time';

// QC 02/12: trợ lý mua sắm lên kế hoạch chi trước rồi mới đưa món
type Cat = FinanceContext['categories'][number];
const cat = (key: Cat['key'], label: string, limit: number | null, spent: number, priority: Cat['priority'] = 2): Cat => ({
  key,
  label,
  priority,
  limit,
  spent,
  remaining: limit === null ? null : limit - spent,
  pct: limit ? spent / limit : null,
  perDayLeft: null,
});
// Ngày 18/30, còn 13 ngày (tính cả hôm nay)
const ctxOf = (categories: Cat[]): FinanceContext => ({
  month: '2026-11',
  today: '2026-12-02',
  daysLeft: 13,
  cycle: cycleOf(15),
  periodStart: '2026-11-15',
  periodEnd: '2026-12-14',
  periodDays: 30,
  categories,
  totalLimit: 0,
  totalSpent: 0,
  totalRemaining: 0,
  top: null,
});

describe('kế hoạch mua sắm', () => {
  const shop = cat('shopping', 'Mua sắm', 1_500_000, 520_000);
  // Giải trí chi chậm (bớt được), Ăn uống chi đều tới hết tháng (không rút cạn)
  const ctx = ctxOf([shop, cat('food', 'Ăn uống', 2_000_000, 965_000, 3), cat('entertainment', 'Giải trí', 600_000, 100_000, 1), cat('bills', 'Hóa đơn', 1_200_000, 900_000)]);

  it('giá nêu vừa phần còn lại: nói còn lại bao nhiêu sau khi mua, tìm món tới giá đó', () => {
    const p = shoppingPlan(ctx, shop, 500_000)!;
    expect(p.lead).toBe('Mua sắm còn 980.000đ cho 13 ngày còn lại của tháng (ngân sách 1.500.000đ). Mua món tới 500.000đ thì Mua sắm còn 480.000đ cho 13 ngày còn lại.');
    expect(p.cap).toBe(500_000);
  });

  it('giá nêu vượt: nói vượt bao nhiêu, tìm món dưới phần còn lại, bù từ mục bớt được', () => {
    const p = shoppingPlan(ctx, shop, 1_100_000)!;
    expect(p.lead).toContain('Món 1.100.000đ sẽ làm Mua sắm vượt 120.000đ.');
    expect(p.lead).toContain('chuyển 120.000đ từ Giải trí (còn 500.000đ) sang, nhắn "chuyển 120.000đ từ giải trí sang mua sắm"');
    expect(p.cap).toBe(980_000);
  });

  it('không rút cạn mục đang chi đều: không mục nào bớt được đủ thì đợi tháng mới', () => {
    const p = shoppingPlan(ctx, shop, 2_000_000)!;
    expect(p.lead).toContain('Món 2.000.000đ sẽ làm Mua sắm vượt 1.020.000đ.');
    expect(p.lead).not.toContain('Ăn uống');
    expect(p.lead).toContain('đợi tháng mới từ 15/12');
  });

  it('không nêu giá: mức tìm là phần còn lại', () => {
    const p = shoppingPlan(ctx, shop, null)!;
    expect(p.cap).toBe(980_000);
    expect(p.lead).toContain('Món dưới 980.000đ thì tháng này không vượt');
  });

  it('mục đã hết ngân sách: không gợi ý món khi không nêu giá', () => {
    const over = cat('shopping', 'Mua sắm', 1_500_000, 1_600_000);
    const p = shoppingPlan(ctxOf([over, cat('entertainment', 'Giải trí', 600_000, 100_000, 1)]), over, null)!;
    expect(p.cap).toBe(0);
    expect(p.lead).toContain('Mua sắm tháng này đã hết ngân sách (đã chi 1.600.000đ trên 1.500.000đ)');
    expect(p.lead).toContain('đợi tháng mới từ 15/12');
  });

  it('chưa đặt ngân sách Mua sắm: không có kế hoạch (gợi ý như cũ)', () => {
    expect(shoppingPlan(ctx, cat('shopping', 'Mua sắm', null, 0), 500_000)).toBeNull();
  });

  it('tool search_catalog: kế hoạch trước, mọi thẻ không quá mức của kế hoạch', async () => {
    const tool = AGENT_TOOLS.find((t) => t.name === 'search_catalog')!;
    const out = await tool.run({ query: 'tai nghe', kind: 'product', max_price: 2_000_000 }, { ctx } as never);
    expect(out.final!.reply).toMatch(/^Mua sắm còn 980\.000đ cho 13 ngày/);
    expect(out.final!.reply).toContain('Đây là vài lựa chọn "tai nghe" dưới 980.000đ:');
    expect(out.final!.cards!.length).toBeGreaterThan(0);
    for (const c of out.final!.cards!) {
      expect(c.price_max).toBeLessThanOrEqual(980_000);
      expect(out.amounts).toContain(c.price_max);
    }
  });
});

describe('chat: gợi ý mua sắm có kế hoạch trước danh sách', () => {
  async function chat(message: string) {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo2' }).expect(201);
    return (await request(app).post('/api/chat').set({ Authorization: `Bearer ${login.body.token}` }).send({ message, session_id: 'shop' }).expect(200)).body;
  }
  const n = (x: string) => Number(x.replace(/\./g, ''));

  it('giá nêu vừa: còn lại sau khi mua đúng bằng phần còn lại trừ giá; thẻ không quá giá', async () => {
    const r = await chat('mua tai nghe dưới 500k');
    const m = r.reply.match(/^Mua sắm còn ([\d.]+)đ cho \d+ ngày còn lại của tháng .*Mua món tới 500\.000đ thì Mua sắm còn ([\d.]+)đ/);
    expect(m).not.toBeNull();
    expect(n(m![2]!)).toBe(n(m![1]!) - 500_000);
    expect(r.recommendation_cards.length).toBeGreaterThan(0);
    for (const c of r.recommendation_cards) expect(c.price_max).toBeLessThanOrEqual(500_000);
  });

  it('câu chung chung không nêu giá: vẫn có món, giá không quá phần còn lại', async () => {
    const r = await chat('gợi ý đồ mua sắm');
    const left = n(r.reply.match(/^Mua sắm còn ([\d.]+)đ/)![1]!);
    expect(r.reply).not.toContain('mức bạn nói');
    expect(r.recommendation_cards.length).toBeGreaterThan(0);
    for (const c of r.recommendation_cards) expect(c.price_max).toBeLessThanOrEqual(left);
  });
});
