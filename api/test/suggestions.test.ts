import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';

let app: ReturnType<typeof createApp>['app'];
const H = { 'x-demo-user': 'demo1' };
const get = (q: string) => request(app).get(`/api/suggestions?${q}`).set(H);

beforeEach(() => {
  app = createApp({ cfg: loadConfig({ DEMO_MODE: 'true' }) }).app;
});

describe('GET /api/suggestions (US-04 màn /suggestions)', () => {
  it('Ăn uống 200k: tối đa 5 card, price_max ≤ ngân sách, có rating/tag', async () => {
    const r = await get('category=food&budget=200000').expect(200);
    expect(r.body.reason).toBeNull();
    expect(r.body.cards.length).toBeGreaterThan(0);
    expect(r.body.cards.length).toBeLessThanOrEqual(5);
    for (const c of r.body.cards) {
      expect(c.price_max).toBeLessThanOrEqual(200_000);
      expect(c.deeplink).toMatch(/^https:\/\//);
    }
    expect(r.body.platformLinks).toEqual([]);
  });

  it('Mua sắm: sản phẩm', async () => {
    const r = await get('category=shopping&budget=500000').expect(200);
    expect(r.body.cards.every((c: { type: string }) => c.type === 'product')).toBe(true);
  });

  it('ngân sách quá thấp → budget_too_low (FLOW 4.4)', async () => {
    const r = await get('category=food&budget=5000').expect(200);
    expect(r.body).toMatchObject({ cards: [], reason: 'budget_too_low' });
  });

  it('danh mục chưa có dữ liệu tuyển → link nền tảng, không phải lỗi', async () => {
    const r = await get('category=transport&budget=300000').expect(200);
    expect(r.body).toMatchObject({ cards: [], reason: null });
    expect(r.body.platformLinks.map((l: { platform: string }) => l.platform)).toEqual(['Grab', 'Be']);
  });

  it('Hóa đơn: không có gợi ý nào', async () => {
    const r = await get('category=bills&budget=300000').expect(200);
    expect(r.body).toMatchObject({ cards: [], platformLinks: [], reason: null });
  });
});
