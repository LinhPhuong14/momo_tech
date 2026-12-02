import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { budgetSpan } from '../src/chat/budgetSpan';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { recommend } from '../src/services/recommendation';

// Linh 02/12: "còn 1tr cho 15 ngày mà đề xuất món 500k/bữa, 1 ngày 3 bữa"
async function session() {
  const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
  const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
  const H = { Authorization: `Bearer ${login.body.token}` };
  const sid = `m${Math.random().toString(36).slice(2, 8)}`;
  const chat = async (message: string) => (await request(app).post('/api/chat').set(H).send({ message, session_id: sid }).expect(200)).body;
  return { app, H, chat };
}
const maxOf = (cards: { price_max: number }[]) => Math.max(0, ...cards.map((c) => c.price_max));

describe('khoảng ngày nói rõ không bị chữ "mỗi ngày" phía sau xoá mất', () => {
  it.each([
    ['1tr cho 15 ngày, mỗi ngày 3 bữa ăn gì', 15],
    ['còn 1tr cho 15 ngày thì hôm nay ăn gì', 15],
    ['500k dùng trong 10 ngày, mỗi ngày ăn gì', 10],
  ])('%s → %i ngày', (t, days) => expect(budgetSpan(t, '2026-12-02', 13)?.days).toBe(days));
  it.each(['500k mỗi ngày', 'mỗi ngày 3 bữa ăn gì'])('%s → không chia', (t) => expect(budgetSpan(t, '2026-12-02', 13)).toBeNull());
});

describe('kế hoạch 3 bữa theo đúng mức mỗi ngày', () => {
  it('"1tr cho 15 ngày, mỗi ngày 3 bữa" giữ 66.000đ mỗi ngày, không món nào vượt mức ngày', async () => {
    const { chat } = await session();
    const r = await chat('1tr cho 15 ngày, mỗi ngày 3 bữa ăn gì');
    expect(r.reply).toContain('66.000đ mỗi ngày');
    expect(r.reply).not.toMatch(/bít tết/i);
    expect(maxOf(r.recommendation_cards ?? [])).toBeLessThanOrEqual(66_000);
    // Không hứa "mỗi ngày một thực đơn" rồi lặp lại đúng một thực đơn
    const days = [...r.reply.matchAll(/Ngày \d+: ([^.]+)\./g)].map((m) => m[1]);
    if (days.length > 1) expect(new Set(days).size).toBeGreaterThan(1);
  });

  it('không nêu số: cùng mức "Mỗi ngày còn chi được" trên Tổng quan, không còn 18.000đ', async () => {
    const { app, H, chat } = await session();
    const ins = (await request(app).get('/api/insights').set(H).expect(200)).body;
    const r = await chat('lên kế hoạch ăn 3 bữa hôm nay');
    expect(r.reply).not.toContain('18.000đ');
    expect(r.reply).toContain(`${ins.perDayLeft.toLocaleString('vi-VN')}đ`);
  });
});

describe('gợi ý một món', () => {
  it('mức cả ngày chia ba bữa: "còn 1tr cho 15 ngày thì hôm nay ăn gì" không gợi ý món quá 22.000đ', async () => {
    const { chat } = await session();
    const r = await chat('còn 1tr cho 15 ngày thì hôm nay ăn gì');
    expect(r.reply).toContain('mỗi bữa 22.000đ');
    // Không món nào có giá tối đa dưới 22.000đ: đưa món rẻ nhất có quán bán trong mức và nói rõ khoảng giá, không trả cụt
    const cards = r.recommendation_cards ?? [];
    expect(cards.length).toBeGreaterThan(0);
    expect(r.reply).toMatch(/có quán bán từ [\d.]+đ \(quán đắt nhất tới [\d.]+đ\)/);
    for (const c of cards) expect(Number(c.price_display.match(/^(\d+)k/)![1]) * 1000).toBeLessThanOrEqual(22_000);
  });

  it('số nêu lớn hơn phần Ăn uống còn lại: gợi ý trong phần còn lại và nói rõ', async () => {
    const { chat } = await session();
    const r = await chat('gợi ý ăn gì với 1tr');
    // Một món là một bữa: tổng giới hạn ở phần còn lại, từng món giới hạn ở mức một bữa (cùng meal_cap)
    const cap = Number(r.reply.match(/^Ăn uống tháng này chỉ còn 240\.000đ, nên mình gợi ý món dưới ([\d.]+)đ cho một bữa:/)![1]!.replace(/\./g, ''));
    expect(cap).toBeGreaterThanOrEqual(30_000);
    expect(cap).toBeLessThanOrEqual(80_000);
    expect(maxOf(r.recommendation_cards)).toBeLessThanOrEqual(cap);
  });

  it('cùng món không đổi giá theo ngân sách: biến thể giá ở giữa, không phải biến thể sát mức', () => {
    const big = recommend({ intentType: 'food', budget: 1_000_000, text: 'bánh mì thịt nướng' }).cards[0]!;
    const mid = recommend({ intentType: 'food', budget: 66_000, text: 'bánh mì thịt nướng' }).cards[0]!;
    expect(big.price_max).toBe(mid.price_max);
    expect(mid.price_max).toBeLessThan(66_000);
  });
});

describe('Thử thách: gợi ý cho bữa tiếp theo dùng mức một bữa', () => {
  it('/week shopping.budget không quá meal_cap của /suggestions', async () => {
    const { app, H } = await session();
    const week = (await request(app).post('/api/week').set(H).send({}).expect(200)).body;
    const sug = (await request(app).get('/api/suggestions?category=food&budget=240000').set(H).expect(200)).body;
    expect(week.shopping.budget).toBeLessThanOrEqual(sug.meal_cap);
    expect(week.shopping.budget).toBeLessThanOrEqual(week.today_left);
    expect(maxOf(week.shopping.cards)).toBeLessThanOrEqual(week.shopping.budget);
  });
});
