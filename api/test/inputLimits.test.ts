import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';

// QC 30/11: CSV-BIG, CSV-WRONGCT, AUTH-REG-4 (lỗi đầu vào phải là 4xx, không 500)
describe('đầu vào lớn hoặc sai kiểu trả 4xx', () => {
  async function setup() {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo2' }).expect(201);
    return { app, H: { Authorization: `Bearer ${login.body.token}` } };
  }

  it('[CSV-BIG] CSV 20.000 dòng trả 413 payload_too_large trong vài giây', async () => {
    const { app, H } = await setup();
    const lines = ['date,amount,category,description', ...Array.from({ length: 20_000 }, (_, i) => `2026-11-${String((i % 28) + 1).padStart(2, '0')},${10_000 + i},food,Bữa ${i}`)];
    const t0 = Date.now();
    const r = await request(app).post('/api/transactions/import').set(H).set('Content-Type', 'text/csv').send(lines.join('\n'));
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('payload_too_large');
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  it('[CSV-WRONGCT] nhập CSV với content-type sai trả 415', async () => {
    const { app, H } = await setup();
    const form = await request(app).post('/api/transactions/import').set(H).set('Content-Type', 'application/x-www-form-urlencoded').send('a=1');
    expect(form.status).toBe(415);
    const json = await request(app).post('/api/transactions/import').set(H).send({ csv: 'x' });
    expect(json.status).toBe(415);
  });

  it('route JSON nhận body không phải JSON: 415; JSON hỏng: 400 bad_json; JSON quá lớn: 413', async () => {
    const { app, H } = await setup();
    const txt = await request(app).post('/api/transactions').set(H).set('Content-Type', 'text/plain').send('amount=1');
    expect(txt.status).toBe(415);
    expect(txt.body.error.code).toBe('unsupported_media_type');
    const bad = await request(app).post('/api/transactions').set(H).set('Content-Type', 'application/json').send('{"amount": 1,');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('bad_json');
    const big = await request(app).post('/api/transactions').set(H).send({ amount: 1, category: 'food', description: 'x'.repeat(200_000) });
    expect(big.status).toBe(413);
  });

  it('POST không có body (vd nút hành động) vẫn chạy', async () => {
    const { app, H } = await setup();
    const r = await request(app).post('/api/challenge/skip').set(H);
    expect(r.status).toBeLessThan(500);
    expect(r.status).not.toBe(415);
  });
});
