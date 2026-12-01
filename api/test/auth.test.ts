import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword, verifyPassword } from '../src/lib/password';
import { currentMonthVN } from '../src/lib/time';

let built: ReturnType<typeof createApp>;
const register = (body: object) => request(built.app).post('/api/auth/register').send(body);
const login = (body: object) => request(built.app).post('/api/auth/login').send(body);
const anh = { name: 'Nguyễn Minh Anh', email: 'MinhAnh@Example.com ', password: 'abc123' };

beforeEach(() => {
  built = createApp({ cfg: loadConfig({ DEMO_MODE: 'true' }) });
});

describe('POST /api/auth/register (FLOW 1.2)', () => {
  it('201: trả token dùng được, email chuẩn hoá, chưa có ngân sách', async () => {
    const r = await register(anh).expect(201);
    expect(r.body.user).toMatchObject({ name: 'Nguyễn Minh Anh', email: 'minhanh@example.com' });
    expect(r.body.has_budget).toBe(false);
    const dash = await request(built.app).get('/api/dashboard').set('authorization', `Bearer ${r.body.token}`).expect(200);
    expect(dash.body.categories).toEqual([]);
  });

  it('409 khi email đã đăng ký (không phân biệt hoa thường)', async () => {
    await register(anh).expect(201);
    const r = await register({ ...anh, email: 'minhanh@EXAMPLE.com' }).expect(409);
    // QC 01/12: câu trung tính, không xác nhận email đã có tài khoản
    expect(r.body.error).toEqual({ code: 'register_failed', message: 'Không tạo được tài khoản với email này. Nếu bạn đã có tài khoản, hãy đăng nhập hoặc dùng email khác.' });
    expect(JSON.stringify(r.body)).not.toMatch(/đã được đăng ký|email_taken/);
  });

  it('409 với email của tài khoản demo', async () => {
    await register({ ...anh, email: 'demo1@test.com' }).expect(409);
  });

  it('400 kèm lỗi từng ô, đúng câu chữ của FLOW', async () => {
    const r = await register({ name: ' ', email: 'abc', password: '123' }).expect(400);
    expect(r.body.error.fields).toEqual({
      name: 'Vui lòng nhập tên',
      email: 'Email không hợp lệ',
      password: 'Mật khẩu tối thiểu 6 ký tự',
    });
  });

  it('400 khi mật khẩu dài hơn 72 byte (bcrypt sẽ cắt bớt)', async () => {
    const r = await register({ ...anh, password: 'ậ'.repeat(25) }).expect(400); // 25 × 3 byte
    expect(r.body.error.fields.password).toBe('Mật khẩu quá dài, tối đa 72 ký tự không dấu');
  });

  it('không lưu mật khẩu dạng chữ thường', async () => {
    const r = await register(anh).expect(201);
    const u = await built.deps.repo.getUser(r.body.user.id);
    expect(u?.passwordHash).toMatch(/^\$2[aby]\$10\$/);
    expect(u?.passwordHash).not.toContain('abc123');
  });
});

describe('POST /api/auth/login (FLOW 1.3)', () => {
  it('200: đúng mật khẩu; has_budget theo ngân sách tháng này', async () => {
    const reg = await register(anh).expect(201);
    const r1 = await login({ email: 'minhanh@example.com', password: 'abc123' }).expect(200);
    expect(r1.body).toMatchObject({ user: { id: reg.body.user.id }, has_budget: false });

    await built.deps.repo.upsertBudgets(reg.body.user.id, currentMonthVN(), [
      { key: 'food', label: 'Ăn uống', icon: 'utensils', limit: 2_000_000, priority: 2 },
    ]);
    const r2 = await login({ email: 'MINHANH@example.com', password: 'abc123' }).expect(200);
    expect(r2.body.has_budget).toBe(true);
  });

  // QC 30/11 AUTH-LOGIN-ENUM: email chưa có và sai mật khẩu trả cùng một lỗi (trước đây 404 riêng, lộ email đã đăng ký)
  it('[AUTH-LOGIN-ENUM] sai mật khẩu và email chưa có trả cùng 401 invalid_credentials', async () => {
    await register(anh).expect(201);
    const wrong = await login({ email: 'minhanh@example.com', password: 'sai-roi' }).expect(401);
    const none = await login({ email: 'chua-co@example.com', password: 'abc123' }).expect(401);
    expect(wrong.body).toEqual(none.body);
    expect(none.body.error).toEqual({ code: 'invalid_credentials', message: 'Email hoặc mật khẩu chưa đúng.' });
  });

  it('demo1@test.com / demo123 mở bản sao riêng mỗi lần đăng nhập', async () => {
    const a = await login({ email: 'demo1@test.com', password: 'demo123' }).expect(200);
    const b = await login({ email: 'Demo1@Test.com', password: 'demo123' }).expect(200);
    expect(a.body.user.id).toMatch(/^u_demo1_/);
    expect(a.body.user.id).not.toBe(b.body.user.id);
    expect(a.body).toMatchObject({ user: { name: 'Minh Anh' }, has_budget: true });

    // Bản sao của a đổi dữ liệu không ảnh hưởng b (Change Boundaries #7)
    const auth = (t: string) => ({ authorization: `Bearer ${t}` });
    await request(built.app).post('/api/transactions').set(auth(a.body.token)).send({ amount: 390_000, category: 'food' }).expect(201);
    const food = async (t: string) =>
      (await request(built.app).get('/api/dashboard').set(auth(t))).body.categories.find((c: { key: string }) => c.key === 'food').spent;
    expect(await food(a.body.token)).toBe(2_150_000);
    expect(await food(b.body.token)).toBe(1_760_000);

    await login({ email: 'demo2@test.com', password: 'sai' }).expect(401);
  });

  it('DEMO_MODE tắt: email demo không đăng nhập được', async () => {
    built = createApp({ cfg: loadConfig({ DEMO_MODE: 'false' }) });
    await login({ email: 'demo1@test.com', password: 'demo123' }).expect(401);
  });
});

describe('password', () => {
  it('mỗi lần băm một salt khác, verify đúng/sai', async () => {
    const [h1, h2] = await Promise.all([hashPassword('abc123'), hashPassword('abc123')]);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword('abc123', h1)).toBe(true);
    expect(await verifyPassword('abc124', h1)).toBe(false);
    expect(await verifyPassword('abc123', 'rác')).toBe(false);
  });
});
