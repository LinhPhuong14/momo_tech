import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { addMonths, todayVN } from '../src/lib/time';

// QC vòng 4 (01/12): tháng không tồn tại, khoảng hạn mức, tổng khi có danh mục chưa đặt hạn mức
const H = { 'x-demo-user': 'demo1' };
const month = todayVN().slice(0, 7);

describe('[R4-890/909/910] tháng không tồn tại trả 400, không 500', () => {
  it.each(['2026-13', '2026-00', '2026-1', 'abcd-ef'])('%s', async (m) => {
    const app = createApp({ cfg: loadConfig() }).app;
    expect((await request(app).get(`/api/dashboard?month=${m}`).set(H)).status).toBe(400);
    expect((await request(app).get(`/api/budget?month=${m}`).set(H)).status).toBe(400);
    const w = await request(app).post('/api/budget').set(H).send({ month: m, items: [{ key: 'food', limit: 2_000_000, priority: 2 }] });
    expect(w.status).toBe(400);
  });
  it('biên: 01 và 12 hợp lệ', async () => {
    const app = createApp({ cfg: loadConfig() }).app;
    await request(app).get(`/api/dashboard?month=${month.slice(0, 4)}-01`).set(H).expect(200);
    await request(app).get(`/api/dashboard?month=${month.slice(0, 4)}-12`).set(H).expect(200);
  });
});

describe('[R4-859/866] hạn mức danh mục trong khoảng 10.000đ đến 1.000.000.000đ', () => {
  const save = (limit: number) =>
    request(createApp({ cfg: loadConfig() }).app).post('/api/budget').set(H).send({ month, items: [{ key: 'food', limit, priority: 2 }] });
  it.each([999, 9_999, 1_000_000_001, 10_000_000_000])('%d bị 400 limit_out_of_range', async (v) => {
    const r = await save(v);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('limit_out_of_range');
    expect(r.body.error.fields['items.0.limit']).toContain('10.000đ');
  });
  it.each([10_000, 1_000_000_000])('%d được lưu', async (v) => {
    expect((await save(v)).status).toBe(200);
  });
});

describe('[R4-870/963] danh mục để trống hạn mức không làm "còn chi được" âm', () => {
  it('bỏ hạn mức Ăn uống: tổng đã chi chỉ gồm danh mục có hạn mức, Ăn uống vẫn hiện số đã chi', async () => {
    const app = createApp({ cfg: loadConfig() }).app;
    const before = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    const items = before.categories.map((c: { key: string; limit: number | null }) => ({ key: c.key, limit: c.key === 'food' ? null : c.limit, priority: 2 }));
    await request(app).post('/api/budget').set(H).send({ month: before.month, items }).expect(200);
    const d = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    const food = d.categories.find((c: { key: string }) => c.key === 'food');
    expect(food).toMatchObject({ limit: null, status: 'none' });
    expect(food.spent).toBeGreaterThan(0);
    const tracked = d.categories.filter((c: { limit: number | null }) => c.limit !== null);
    expect(d.totalSpent).toBe(tracked.reduce((s: number, c: { spent: number }) => s + c.spent, 0));
    expect(tracked.every((c: { spent: number; limit: number }) => c.spent <= c.limit) ? d.totalLimit - d.totalSpent : 0).toBeGreaterThanOrEqual(0);
  });
  it('kỳ chưa đặt hạn mức nào: tổng đã chi vẫn cộng tất cả', async () => {
    const { spentTracked } = await import('../src/services/budget');
    expect(spentTracked([{ limit: null, spent: 50_000 }, { limit: null, spent: 30_000 }])).toBe(80_000);
    expect(spentTracked([{ limit: 100_000, spent: 50_000 }, { limit: null, spent: 30_000 }])).toBe(50_000);
    void addMonths;
  });
});

describe('[R4-673] bỏ qua gợi ý tái phân bổ', () => {
  it('sau Bỏ qua: Tổng quan không còn cảnh báo, chi thêm cùng mức không nhắc lại; appliedAt là ISO 8601', async () => {
    const app = createApp({ cfg: loadConfig() }).app;
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const A = { Authorization: `Bearer ${login.body.token}` };
    await request(app).post('/api/transactions').set(A).send({ amount: 390_000, category: 'food' }).expect(201);
    const food = async () => (await request(app).get('/api/dashboard').set(A)).body.categories.find((c: { key: string }) => c.key === 'food');
    expect((await food()).hasAlert).toBe(true);
    await request(app).post('/api/reallocation/dismiss').set(A).send({ category: 'food' }).expect(200);
    expect((await food()).hasAlert).toBe(false);
    const more = await request(app).post('/api/transactions').set(A).send({ amount: 10_000, category: 'food' }).expect(201);
    expect(more.body.alert ?? null).toBeNull();
    expect((await food()).hasAlert).toBe(false);
    const ap = await request(app).post('/api/reallocation/apply').set(A).send({ from_category: 'entertainment', to_category: 'food', transfer_amount: 100_000 }).expect(200);
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
    expect(ap.body.reallocation.appliedAt).toMatch(iso);
    const hist = (await request(app).get('/api/reallocation/history').set(A).expect(200)).body;
    expect(hist[0].appliedAt).toMatch(iso);
  });
});
