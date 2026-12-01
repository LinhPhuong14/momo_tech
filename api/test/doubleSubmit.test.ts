import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { todayVN } from '../src/lib/time';

/** QC 01/12: gửi trùng khi không có Idempotency-Key (bấm đúp, script, nhiều instance serverless). */
describe('chống ghi trùng không cần Idempotency-Key', () => {
  const H = { 'x-demo-user': 'demo1' };
  const cfg = loadConfig({ ...process.env, LLM_PROVIDER: 'mock' });
  const body = { amount: 50_000, category: 'food', merchant: 'Cơm tấm', description: 'test bấm đúp' };
  const count = async (repo: MemoryRepo) => (await repo.listTransactions('u_demo1', todayVN(), todayVN())).filter((t) => t.description === 'test bấm đúp').length;

  it('5 lần thêm giống hệt đồng thời chỉ ghi 1, các lần sau nhận lại cùng giao dịch', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg, repo });
    const rs = await Promise.all(Array.from({ length: 5 }, () => request(app).post('/api/transactions').set(H).send(body)));
    expect(rs.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(rs.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(4);
    expect(await count(repo)).toBe(1);
  });

  it('hai instance dùng chung DB: gửi song song vẫn chỉ ghi 1', async () => {
    const repo = new MemoryRepo();
    const a = createApp({ cfg, repo }).app;
    const b = createApp({ cfg, repo }).app;
    await Promise.all([a, b, a, b].map((app) => request(app).post('/api/transactions').set(H).send(body).expect(201)));
    expect(await count(repo)).toBe(1);
  });

  afterEach(() => vi.useRealTimers());

  it('bấm lại sau hơn 3 giây thì vẫn ghi (hai ly cà phê là hai khoản)', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg, repo });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T05:00:00Z'));
    await request(app).post('/api/transactions').set(H).send(body).expect(201);
    expect((await request(app).post('/api/transactions').set(H).send(body).expect(201)).headers['idempotent-replayed']).toBe('true');
    vi.setSystemTime(new Date('2026-12-01T05:00:04Z'));
    const again = await request(app).post('/api/transactions').set(H).send(body).expect(201);
    expect(again.headers['idempotent-replayed']).toBeUndefined();
    expect(await count(repo)).toBe(2);
  });

  it('khác nội dung không bị gộp', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg, repo });
    await Promise.all([50_000, 60_000].map((amount) => request(app).post('/api/transactions').set(H).send({ ...body, amount }).expect(201)));
    expect(await count(repo)).toBe(2);
  });

  it('ghi chú quá 200 ký tự bị từ chối', async () => {
    const { app } = createApp({ cfg, repo: new MemoryRepo() });
    await request(app).post('/api/transactions').set(H).send({ ...body, description: 'x'.repeat(100_000) }).expect((r) => expect([400, 413]).toContain(r.status));
  });
});
