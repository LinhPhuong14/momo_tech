import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';

// QC 30/11: RE-APPLY-from_bills_(fixed)
describe('áp dụng tái phân bổ kiểm lại quy tắc nguồn', () => {
  async function overFood() {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    await request(app).post('/api/transactions').set(H).send({ amount: 390_000, category: 'food' }).expect(201);
    const apply = (from: string, to: string, amount = 50_000) =>
      request(app).post('/api/reallocation/apply').set(H).send({ from_category: from, to_category: to, transfer_amount: amount });
    return { apply };
  }

  it('[RE-APPLY-from_bills_(fixed)] không lấy từ Hóa đơn & Tiện ích: 400 invalid_source', async () => {
    const { apply } = await overFood();
    const r = await apply('bills', 'food').expect(400);
    expect(r.body.error.code).toBe('invalid_source');
    expect(r.body.error.message).toContain('hóa đơn cố định');
  });

  it('cùng danh mục nguồn và đích: 400 same_category, không phải "không còn đủ"', async () => {
    const { apply } = await overFood();
    const r = await apply('food', 'food').expect(400);
    expect(r.body.error.code).toBe('same_category');
  });

  it('nguồn hợp lệ vẫn áp dụng được', async () => {
    const { apply } = await overFood();
    await apply('entertainment', 'food', 150_000).expect(200);
  });
});
