import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';

let app: ReturnType<typeof createApp>['app'];
const H = { 'x-demo-user': 'demo1' };

beforeEach(() => {
  app = createApp({ cfg: loadConfig() }).app;
});

describe('Cảnh A end-to-end (demo1, mock LLM)', () => {
  it('88% → thêm 390k → over 150k → 2 gợi ý → apply → hết vượt', async () => {
    const d0 = await request(app).get('/api/dashboard').set(H).expect(200);
    const food0 = d0.body.categories.find((c: { key: string }) => c.key === 'food');
    expect(food0).toMatchObject({ spent: 1_760_000, limit: 2_000_000, status: 'warning' });

    const tx = await request(app).post('/api/transactions').set(H).send({ amount: 390_000, category: 'food' }).expect(201);
    expect(tx.body.alert).toMatchObject({ level: 'over', excess: 150_000, message: 'Ăn uống vượt ngân sách 150.000đ' });

    const d1 = await request(app).get('/api/dashboard').set(H);
    expect(d1.body.categories[0]).toMatchObject({ key: 'food', status: 'over', hasAlert: true });

    const sg = await request(app).post('/api/reallocation/suggest').set(H).send({ exceeded_category: 'food' }).expect(200);
    expect(sg.body.suggestions.map((s: { fromCategory: string }) => s.fromCategory)).toEqual(['entertainment', 'shopping', 'other']);

    await request(app)
      .post('/api/reallocation/apply')
      .set(H)
      .send({ from_category: 'entertainment', to_category: 'food', transfer_amount: 150_000 })
      .expect(200);
    const d2 = await request(app).get('/api/dashboard').set(H);
    const food2 = d2.body.categories.find((c: { key: string }) => c.key === 'food');
    expect(food2).toMatchObject({ limit: 2_150_000, remaining: 0, hasAlert: false });

    // apply lần 2 → 409
    await request(app)
      .post('/api/reallocation/apply')
      .set(H)
      .send({ from_category: 'shopping', to_category: 'food', transfer_amount: 150_000 })
      .expect(409);

    // khôi phục demo
    await request(app).post('/api/demo/reset').set(H).expect(200);
    const d3 = await request(app).get('/api/dashboard').set(H);
    expect(d3.body.categories.find((c: { key: string }) => c.key === 'food').spent).toBe(1_760_000);
  });
});

describe('POST /api/chat', () => {
  const chat = (message: string, session_id = 's1') => request(app).post('/api/chat').set(H).send({ message, session_id });

  it('financial: đúng số, không card', async () => {
    const r = await chat('Còn bao nhiêu tiền ăn uống tháng này?').expect(200);
    expect(r.body.intent).toBe('financial_query');
    expect(r.body.reply).toContain('240.000đ');
    expect(r.body.recommendation_cards).toBeNull();
  });

  it('recommendation: card ≤ budget', async () => {
    const r = await chat('Hôm nay ăn gì với 150k?').expect(200);
    expect(r.body.recommendation_cards.length).toBeGreaterThanOrEqual(3);
    expect(r.body.recommendation_cards.every((c: { price_max: number }) => c.price_max <= 150_000)).toBe(true);
  });

  it('grocery: combo', async () => {
    const r = await chat('Mua rau củ 100k được gì?').expect(200);
    expect(r.body.recommendation_cards[0].type).toBe('combo');
  });

  it('out of scope', async () => {
    const r = await chat('Hôm nay thời tiết Hà Nội thế nào?');
    expect(r.body).toMatchObject({ intent: 'out_of_scope', recommendation_cards: null });
  });

  it('tin thứ 21 → limit_reached', async () => {
    for (let i = 0; i < 20; i++) await chat('Ngân sách tháng này?', 'lim');
    const r = await chat('Ngân sách tháng này?', 'lim');
    expect(r.body).toMatchObject({ intent: 'limit_reached', turn_count: 20 });
  });

  it('thiếu auth → 401, input sai → 400', async () => {
    await request(app).post('/api/chat').send({ message: 'hi', session_id: 'x' }).expect(401);
    await request(app).post('/api/chat').set(H).send({ message: '' }).expect(400);
  });
});
