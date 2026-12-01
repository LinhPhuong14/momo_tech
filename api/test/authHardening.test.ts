import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { LoginBackoff } from '../src/lib/loginBackoff';

// QC 30/11: AUTH-BRUTE-AFTER, AUTH-REG-4
describe('chặn dò mật khẩu theo (IP, email)', () => {
  const user = { name: 'Lan', email: 'lan.brute@example.com', password: 'matkhau1' };
  const fromIp = (app: ReturnType<typeof createApp>['app'], ip: string, password: string) =>
    request(app).post('/api/auth/login').set('X-Forwarded-For', ip).send({ email: user.email, password });

  it('[AUTH-BRUTE-AFTER] 5 lần sai từ một IP thì IP đó phải chờ (429, Retry-After); IP khác vẫn đăng nhập được', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    await request(app).post('/api/auth/register').send(user).expect(201);
    for (let i = 0; i < 5; i++) await fromIp(app, '10.0.0.1', 'sai').expect(401);
    const locked = await fromIp(app, '10.0.0.1', user.password).expect(429);
    expect(locked.body.error.code).toBe('too_many_attempts');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    await fromIp(app, '10.0.0.2', user.password).expect(200);
  });

  it('thời gian chờ tăng gấp đôi, tối đa 15 phút; đúng mật khẩu thì xoá', () => {
    let now = 0;
    const b = new LoginBackoff(() => now);
    for (let i = 0; i < 4; i++) b.fail('ip', 'a@x.vn');
    expect(b.retryAfter('ip', 'a@x.vn')).toBe(0);
    b.fail('ip', 'a@x.vn');
    expect(b.retryAfter('ip', 'a@x.vn')).toBe(30);
    b.fail('ip', 'A@X.vn');
    expect(b.retryAfter('ip', 'a@x.vn')).toBe(60);
    for (let i = 0; i < 20; i++) b.fail('ip', 'a@x.vn');
    expect(b.retryAfter('ip', 'a@x.vn')).toBe(900);
    expect(b.retryAfter('ip-khac', 'a@x.vn')).toBe(0);
    now += 901_000;
    expect(b.retryAfter('ip', 'a@x.vn')).toBe(0);
    b.success('ip', 'a@x.vn');
    b.fail('ip', 'a@x.vn');
    expect(b.retryAfter('ip', 'a@x.vn')).toBe(0);
  });
});

describe('[AUTH-REG-4] mật khẩu quá 72 byte trả 400 password_too_long, không 500', () => {
  const long = 'a'.repeat(73);
  const longVi = 'ệ'.repeat(25); // 75 byte UTF-8 dù chỉ 25 ký tự

  it('đăng ký, đăng nhập, đổi mật khẩu, xoá tài khoản', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    for (const pw of [long, longVi]) {
      const r = await request(app).post('/api/auth/register').send({ name: 'Lan', email: 'lan.long@example.com', password: pw }).expect(400);
      expect(r.body.error.code).toBe('password_too_long');
    }
    await request(app).post('/api/auth/register').send({ name: 'Lan', email: 'lan.ok@example.com', password: 'a'.repeat(72) }).expect(201);
    const login = await request(app).post('/api/auth/login').send({ email: 'lan.ok@example.com', password: long }).expect(400);
    expect(login.body.error.code).toBe('password_too_long');
    const ok = await request(app).post('/api/auth/login').send({ email: 'lan.ok@example.com', password: 'a'.repeat(72) }).expect(200);
    const H = { Authorization: `Bearer ${ok.body.token}` };
    expect((await request(app).post('/api/me/password').set(H).send({ current_password: 'a'.repeat(72), new_password: long }).expect(400)).body.error.code).toBe('password_too_long');
    expect((await request(app).delete('/api/me').set(H).send({ password: long }).expect(400)).body.error.code).toBe('password_too_long');
  });
});
