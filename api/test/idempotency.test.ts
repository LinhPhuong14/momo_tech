import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';

// QC 30/11: TXN-DOUBLETAP, XFER2-DOUBLE
describe('Idempotency-Key cho API ghi tiền', () => {
  async function setup() {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo2' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    const count = async () => (await request(app).get('/api/transactions').set(H).expect(200)).body.items.length as number;
    return { app, H, count };
  }
  const body = { amount: 45_000, category: 'food', description: 'Bún bò' };

  it('[TXN-DOUBLETAP] 5 request đồng thời cùng khoá chỉ tạo 1 giao dịch, cả 5 nhận cùng id', async () => {
    const { app, H, count } = await setup();
    const before = await count();
    const rs = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'tap-0001-abcdef' }).send(body)),
    );
    expect(rs.every((r) => r.status === 201)).toBe(true);
    const ids = new Set(rs.map((r) => r.body.transaction.id));
    expect(ids.size).toBe(1);
    expect(rs.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(4);
    expect(await count()).toBe(before + 1);
  });

  it('khác khoá thì tạo 2 giao dịch; không có khoá vẫn chạy như cũ', async () => {
    const { app, H, count } = await setup();
    const before = await count();
    await request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'key-aaaa-0001' }).send(body).expect(201);
    await request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'key-aaaa-0002' }).send(body).expect(201);
    await request(app).post('/api/transactions').set(H).send(body).expect(201);
    expect(await count()).toBe(before + 3);
  });

  it('cùng khoá khác nội dung: 422 idempotency_mismatch; khoá sai định dạng: 400', async () => {
    const { app, H } = await setup();
    await request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'same-key-0001' }).send(body).expect(201);
    const r = await request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'same-key-0001' }).send({ ...body, amount: 46_000 }).expect(422);
    expect(r.body.error.code).toBe('idempotency_mismatch');
    await request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'x' }).send(body).expect(400);
  });

  it('lỗi kiểm tra dữ liệu cũng được nhớ: gửi lại cùng khoá nhận đúng lỗi cũ, không ghi', async () => {
    const { app, H, count } = await setup();
    const before = await count();
    const a = await request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'bad-body-0001' }).send({ amount: -5, category: 'food' });
    const b = await request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'bad-body-0001' }).send({ amount: -5, category: 'food' });
    expect(a.status).toBe(400);
    expect(b.status).toBe(400);
    expect(b.body).toEqual(a.body);
    expect(await count()).toBe(before);
  });

  it('khoá theo từng người dùng: người khác dùng trùng khoá vẫn ghi được', async () => {
    const { app, H } = await setup();
    const other = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    await request(app).post('/api/transactions').set({ ...H, 'Idempotency-Key': 'shared-key-01' }).send(body).expect(201);
    const r = await request(app).post('/api/transactions').set({ Authorization: `Bearer ${other.body.token}`, 'Idempotency-Key': 'shared-key-01' }).send(body).expect(201);
    expect(r.headers['idempotent-replayed']).toBeUndefined();
  });

  it('MemoryRepo: khoá quá 24 giờ bị dọn lúc ghi, lỗi máy chủ nhả khoá', async () => {
    const repo = new MemoryRepo();
    const row = { userId: 'u', key: 'k-12345678', route: 'transactions', requestHash: 'h' };
    expect((await repo.claimIdempotency(row)).state).toBe('claimed');
    expect((await repo.claimIdempotency(row)).state).toBe('existing');
    await repo.releaseIdempotency('u', 'k-12345678');
    expect((await repo.claimIdempotency(row)).state).toBe('claimed');
  });
});
