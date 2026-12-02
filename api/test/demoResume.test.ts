import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { RESUME_MAX_DAYS, resumableSubject } from '../src/middleware/auth';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const cfg = loadConfig();

/** Thêm một khoản chi để có "thao tác của người dùng" cần giữ lại. */
async function spend(app: Parameters<typeof request>[0], token: string) {
  await request(app).post('/api/transactions').set(auth(token)).send({ amount: 43_210, category: 'food', merchant: 'Quán thử' }).expect(201);
}
const mine = async (app: Parameters<typeof request>[0], token: string) =>
  ((await request(app).get('/api/transactions').set(auth(token)).expect(200)).body.items as { amount: number }[]).some((t) => t.amount === 43_210);

describe('mở lại bản thử demo', () => {
  it('gửi token cũ thì dùng lại đúng bản đó (200), giữ khoản chi đã thêm', async () => {
    const { app } = createApp({ cfg });
    const first = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    await spend(app, first.body.token);
    const again = await request(app).post('/api/demo/clone').send({ account: 'demo1', resume: [first.body.token] }).expect(200);
    expect(again.body.user.id).toBe(first.body.user.id);
    expect(await mine(app, again.body.token)).toBe(true);
  });

  it('đăng nhập demo1@test.com kèm token cũ cũng dùng lại bản đó; không kèm thì tạo bản mới', async () => {
    const { app } = createApp({ cfg });
    const first = await request(app).post('/api/auth/login').send({ email: 'demo1@test.com', password: 'demo123' }).expect(200);
    await spend(app, first.body.token);
    const other = (await request(app).post('/api/demo/clone').send({ account: 'demo2' }).expect(201)).body.token;
    const again = await request(app).post('/api/auth/login').send({ email: 'demo1@test.com', password: 'demo123', resume: [other, first.body.token] }).expect(200);
    expect(again.body.user.id).toBe(first.body.user.id);
    expect(await mine(app, again.body.token)).toBe(true);
    const fresh = await request(app).post('/api/auth/login').send({ email: 'demo1@test.com', password: 'demo123' }).expect(200);
    expect(fresh.body.user.id).not.toBe(first.body.user.id);
  });

  it('token của mẫu khác, token giả, tài khoản thật hay tài khoản mẫu dùng chung thì tạo bản mới', async () => {
    const { app } = createApp({ cfg });
    const d2 = (await request(app).post('/api/demo/clone').send({ account: 'demo2' }).expect(201)).body;
    const forged = jwt.sign({ sub: d2.user.id }, 'not-the-server-secret-xxxxxxxx');
    const shared = jwt.sign({ sub: 'u_demo1' }, cfg.JWT_SECRET);
    const reg = await request(app).post('/api/auth/register').send({ name: 'Lan', email: 'lan.resume@test.com', password: 'secret1' }).expect(201);
    for (const t of [d2.token, forged, shared, reg.body.token, 'abc']) {
      const r = await request(app).post('/api/demo/clone').send({ account: 'demo1', resume: [t] }).expect(201);
      expect(r.body.user.id).toMatch(/^u_demo1_/);
    }
  });

  it('bản đã bị xoá thì tạo bản mới; resume sai kiểu trả 400', async () => {
    const { app } = createApp({ cfg });
    const first = (await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201)).body;
    const gone = jwt.sign({ sub: 'u_demo1_deadbeef' }, cfg.JWT_SECRET);
    const r = await request(app).post('/api/demo/clone').send({ account: 'demo1', resume: [gone] }).expect(201);
    expect(r.body.user.id).not.toBe(first.user.id);
    await request(app).post('/api/demo/clone').send({ account: 'demo1', resume: 'x' }).expect(400);
    await request(app).post('/api/demo/clone').send({ account: 'demo1', resume: ['a', 'b', 'c'] }).expect(400);
  });

  it('token quá hạn 7 ngày vẫn mở lại được trong 30 ngày, quá 30 ngày thì không', () => {
    const now = Date.now();
    const iat = (daysAgo: number) => Math.floor((now - daysAgo * 86_400_000) / 1000);
    const expired = jwt.sign({ sub: 'u_demo1_aaaa', iat: iat(10), exp: iat(3) }, cfg.JWT_SECRET);
    expect(resumableSubject(expired, cfg.JWT_SECRET, now)).toBe('u_demo1_aaaa');
    const old = jwt.sign({ sub: 'u_demo1_aaaa', iat: iat(RESUME_MAX_DAYS + 1) }, cfg.JWT_SECRET);
    expect(resumableSubject(old, cfg.JWT_SECRET, now)).toBeNull();
    expect(resumableSubject('abc', cfg.JWT_SECRET, now)).toBeNull();
  });
});
