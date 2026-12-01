import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';

/** QC 01/12: sau khi bù phần vượt có nút Hoàn tác. */
describe('POST /reallocation/undo', () => {
  afterEach(() => vi.useRealTimers());

  async function setup() {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    await request(app).post('/api/transactions').set(H).send({ amount: 390_000, category: 'food' }).expect(201);
    const limits = async () => {
      const d = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
      const of = (k: string) => d.categories.find((c: { key: string }) => c.key === k).limit as number;
      return { food: of('food'), ent: of('entertainment') };
    };
    const apply = async (amount = 150_000) =>
      (await request(app).post('/api/reallocation/apply').set(H).send({ from_category: 'entertainment', to_category: 'food', transfer_amount: amount }).expect(200)).body.reallocation.id as string;
    const undo = (id: string) => request(app).post('/api/reallocation/undo').set(H).send({ id });
    return { limits, apply, undo, app, H };
  }

  it('trả hạn mức hai bên về như trước và xoá khỏi lịch sử; hoàn tác lần hai bị từ chối', async () => {
    const { limits, apply, undo, app, H } = await setup();
    const before = await limits();
    const id = await apply();
    expect(await limits()).toEqual({ food: before.food + 150_000, ent: before.ent - 150_000 });
    await undo(id).expect(200);
    expect(await limits()).toEqual(before);
    const hist = (await request(app).get('/api/reallocation/history').set(H).expect(200)).body;
    expect(hist.map((r: { id: string }) => r.id)).not.toContain(id);
    // Gửi lại sau hơn 3 giây (không còn được gộp như bấm đúp) thì báo đã hoàn tác, không trừ lần nữa
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 5_000);
    const again = await undo(id).expect(409);
    expect(again.body.error.code).toBe('not_latest');
    expect(await limits()).toEqual(before);
  });

  it('chỉ hoàn tác được lần mới nhất', async () => {
    const { apply, undo } = await setup();
    const first = await apply(50_000);
    await apply(60_000);
    expect((await undo(first).expect(409)).body.error.code).toBe('not_latest');
  });

  it('quá 30 phút thì không hoàn tác được', async () => {
    const { apply, undo } = await setup();
    const id = await apply();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    expect((await undo(id).expect(409)).body.error.code).toBe('too_late');
  });
});
