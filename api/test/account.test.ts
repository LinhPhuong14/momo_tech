import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { currentMonthVN } from '../src/lib/time';

describe('Tài khoản: xem, đổi tên, đổi mật khẩu, xoá', () => {
  let built: ReturnType<typeof createApp>;
  let app: ReturnType<typeof createApp>['app'];
  let H: Record<string, string>;
  let userId: string;
  const email = 'lan@example.vn';

  beforeEach(async () => {
    built = createApp({ cfg: loadConfig() });
    app = built.app;
    const r = await request(app).post('/api/auth/register').send({ name: 'Lan', email, password: 'matkhau1' }).expect(201);
    H = { authorization: `Bearer ${r.body.token}` };
    userId = r.body.user.id;
  });

  it('GET /me trả tên, email; tài khoản thật không phải demo', async () => {
    const r = await request(app).get('/api/me').set(H).expect(200);
    expect(r.body).toEqual({ id: userId, name: 'Lan', email, demo: false, payday: 1 });
  });

  it('PATCH /me đổi tên (cắt khoảng trắng); tên rỗng 400', async () => {
    const r = await request(app).patch('/api/me').set(H).send({ name: '  Lan Phương ' }).expect(200);
    expect(r.body.name).toBe('Lan Phương');
    await request(app).patch('/api/me').set(H).send({ name: '   ' }).expect(400);
  });

  it('đổi mật khẩu: sai mật khẩu cũ 400; đúng thì đăng nhập bằng mật khẩu mới, mật khẩu cũ hết dùng được', async () => {
    const wrong = await request(app).post('/api/me/password').set(H).send({ current_password: 'sai', new_password: 'moimoi1' }).expect(400);
    expect(wrong.body.error.code).toBe('wrong_password');
    await request(app).post('/api/me/password').set(H).send({ current_password: 'matkhau1', new_password: '12' }).expect(400);
    await request(app).post('/api/me/password').set(H).send({ current_password: 'matkhau1', new_password: 'moimoi1' }).expect(204);
    await request(app).post('/api/auth/login').send({ email, password: 'matkhau1' }).expect(401);
    await request(app).post('/api/auth/login').send({ email, password: 'moimoi1' }).expect(200);
  });

  it('xoá tài khoản: cần đúng mật khẩu; xoá xong không đăng nhập được, dữ liệu mất, email đăng ký lại được', async () => {
    await request(app).post('/api/budget').set(H).send({ month: currentMonthVN(), items: [{ key: 'food', limit: 1_000_000, priority: 2 }] }).expect(200);
    await request(app).post('/api/transactions').set(H).send({ amount: 50_000, category: 'food' }).expect(201);
    await request(app).delete('/api/me').set(H).send({ password: 'sai' }).expect(400);
    await request(app).delete('/api/me').set(H).send({ password: 'matkhau1' }).expect(204);
    await request(app).get('/api/me').set(H).expect(401);
    await request(app).post('/api/auth/login').send({ email, password: 'matkhau1' }).expect(401); // QC 30/11: không lộ email đã xoá
    expect(await built.deps.repo.listTransactions(userId, '2000-01-01', '2100-01-01')).toEqual([]);
    await request(app).post('/api/auth/register').send({ name: 'Lan', email, password: 'matkhau1' }).expect(201);
  });

  it('tài khoản demo: demo = true, không đổi mật khẩu hay xoá được (403)', async () => {
    const D = { 'x-demo-user': 'demo1' };
    expect((await request(app).get('/api/me').set(D).expect(200)).body.demo).toBe(true);
    await request(app).post('/api/me/password').set(D).send({ current_password: 'demo123', new_password: 'abcdef' }).expect(403);
    await request(app).delete('/api/me').set(D).send({ password: 'demo123' }).expect(403);
  });

  it('401 khi chưa đăng nhập', async () => {
    await request(app).get('/api/me').expect(401);
  });
});
