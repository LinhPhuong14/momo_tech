import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';

// Linh 02/12: lịch chuỗi ngày chọn tháng; giới hạn chat cho giai đoạn thử nội bộ
async function auth() {
  const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
  const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
  return { app, H: { Authorization: `Bearer ${login.body.token}` } };
}

describe('GET /streak/history?month=YYYY-MM', () => {
  it('tháng hiện tại: từ ngày đầu tháng ngân sách tới hôm nay, có tháng trước, không có tháng sau', async () => {
    const { app, H } = await auth();
    const dash = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    const r = (await request(app).get(`/api/streak/history?month=${dash.month}`).set(H).expect(200)).body;
    const today = (await request(app).get('/api/streak/history?days=1').set(H).expect(200)).body.days[0].date;
    expect(r.period).toMatchObject({ month: dash.month, next: null });
    expect(r.period.prev).toMatch(/^\d{4}-\d{2}$/);
    expect(r.days[0].date).toBe(r.period.start);
    expect(r.days.at(-1).date).toBe(today);
    expect(r.period.end >= today).toBe(true);
  });

  it('tháng trước: đủ mọi ngày của tháng đó, next là tháng hiện tại', async () => {
    const { app, H } = await auth();
    const dash = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    const cur = (await request(app).get(`/api/streak/history?month=${dash.month}`).set(H).expect(200)).body;
    const prev = (await request(app).get(`/api/streak/history?month=${cur.period.prev}`).set(H).expect(200)).body;
    expect(prev.period.next).toBe(dash.month);
    expect(prev.days[0].date).toBe(prev.period.start);
    expect(prev.days.at(-1).date).toBe(prev.period.end);
    expect(prev.days.every((d: { status: string }) => ['met', 'missed', 'no_data', 'no_goal'].includes(d.status))).toBe(true);
  });

  it('tháng tương lai, quá xa hoặc sai dạng → 400', async () => {
    const { app, H } = await auth();
    await request(app).get('/api/streak/history?month=2099-01').set(H).expect(400);
    await request(app).get('/api/streak/history?month=2000-01').set(H).expect(400);
    await request(app).get('/api/streak/history?month=2026-13').set(H).expect(400);
  });

  it('kiểu cũ ?days vẫn chạy, không có period', async () => {
    const { app, H } = await auth();
    const r = (await request(app).get('/api/streak/history?days=7').set(H).expect(200)).body;
    expect(r.days).toHaveLength(7);
    expect(r.period).toBeUndefined();
  });
});

describe('giới hạn chat mỗi giờ', () => {
  it('mặc định 300, đổi được qua CHAT_RATE_PER_HOUR', () => {
    const saved = process.env.CHAT_RATE_PER_HOUR;
    delete process.env.CHAT_RATE_PER_HOUR;
    expect(loadConfig().CHAT_RATE_PER_HOUR).toBe(300);
    process.env.CHAT_RATE_PER_HOUR = '50';
    expect(loadConfig().CHAT_RATE_PER_HOUR).toBe(50);
    if (saved === undefined) delete process.env.CHAT_RATE_PER_HOUR;
    else process.env.CHAT_RATE_PER_HOUR = saved;
  });
});
