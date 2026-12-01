import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { addDays, todayVN, weekStartOf } from '../src/lib/time';

describe('POST /api/week (thử thách tuần = thử thách + streak)', () => {
  async function setup() {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/auth/demo-login').send({ account: 'demo2' }).expect(200);
    return { app, H: { Authorization: `Bearer ${login.body.token}` } };
  }

  it('7 ngày Thứ Hai → Chủ nhật, mức từng ngày, tổng tuần, báo cáo hôm qua, gợi ý vừa phần còn lại', async () => {
    const { app, H } = await setup();
    const r = await request(app).post('/api/week').set(H).send({}).expect(200);
    const today = todayVN();
    expect(r.body.week_start).toBe(weekStartOf(today));
    expect(r.body.days).toHaveLength(7);
    expect(r.body.days.map((d: { weekday: string }) => d.weekday)).toEqual(['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']);
    expect(r.body.days.find((d: { date: string }) => d.date === today).status).toBe('today');
    expect(r.body.target).toBe(r.body.days.reduce((s: number, d: { budget: number | null }) => s + (d.budget ?? 0), 0));
    expect(typeof r.body.streak).toBe('number');
    if (r.body.report) expect(r.body.report.date).toBe(addDays(today, -1));
    for (const c of r.body.shopping.cards) expect(c.price_max).toBeLessThanOrEqual(r.body.shopping.budget);
  });

  it('khoản chi sắp tới cộng vào mức của đúng ngày đó', async () => {
    const { app, H } = await setup();
    const base = (await request(app).post('/api/week').set(H).send({}).expect(200)).body;
    const target = base.days.find((d: { status: string }) => d.status === 'future' || d.status === 'today');
    const r = await request(app)
      .post('/api/week')
      .set(H)
      .send({ planned: [{ date: target.date, amount: 300000, label: 'Sinh nhật bạn' }] })
      .expect(200);
    const day = r.body.days.find((d: { date: string }) => d.date === target.date);
    expect(day.planned).toBe(300000);
    expect(day.budget).toBe(target.budget + 300000);
    expect(day.planned_labels).toEqual(['Sinh nhật bạn']);
    expect(r.body.target).toBe(base.target + 300000);
  });

  it('dữ liệu sai bị từ chối', async () => {
    const { app, H } = await setup();
    await request(app).post('/api/week').set(H).send({ planned: [{ date: 'mai', amount: 1, label: 'x' }] }).expect(400);
  });
});
