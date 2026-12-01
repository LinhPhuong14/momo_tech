import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { currentMonthVN, previousMonth, todayVN } from '../src/lib/time';

let app: ReturnType<typeof createApp>['app'];
let H: Record<string, string>;
const month = currentMonthVN();
const nextMonth = (m: string) => {
  const [y, mm] = m.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, mm, 1)).toISOString().slice(0, 7);
};
const items = (over: Record<string, unknown>[] = []) => [
  { key: 'food', limit: 2_000_000, priority: 2 },
  { key: 'transport', limit: 800_000, priority: 3 },
  { key: 'shopping', limit: null, priority: 1 },
  ...over,
];

beforeEach(async () => {
  app = createApp({ cfg: loadConfig({ DEMO_MODE: 'true' }) }).app;
  const r = await request(app).post('/api/auth/register').send({ name: 'Hà', email: 'ha@example.com', password: 'abc123' });
  H = { authorization: `Bearer ${r.body.token}` };
});

describe('GET /api/budget (US-02)', () => {
  it('người dùng mới: 6 danh mục mặc định, ô trống, ưu tiên Trung bình', async () => {
    const r = await request(app).get('/api/budget').set(H).expect(200);
    expect(r.body).toMatchObject({ month, saved: false, copiedFrom: null });
    expect(r.body.items.map((i: { key: string }) => i.key)).toEqual(['food', 'transport', 'shopping', 'entertainment', 'bills', 'other']);
    expect(r.body.items.every((i: { limit: null; priority: number }) => i.limit === null && i.priority === 2)).toBe(true);
    expect(r.body.items[0]).toMatchObject({ label: 'Ăn uống', icon: 'utensils' });
  });

  it('tháng sau chưa lưu → điền sẵn theo tháng này', async () => {
    await request(app).post('/api/budget').set(H).send({ month, items: items() }).expect(200);
    const r = await request(app).get(`/api/budget?month=${nextMonth(month)}`).set(H).expect(200);
    expect(r.body).toMatchObject({ saved: false, copiedFrom: month });
    expect(r.body.items[0]).toMatchObject({ key: 'food', limit: 2_000_000 });
  });
});

describe('POST /api/budget (US-02)', () => {
  it('lưu → dashboard và login phản ánh ngay; danh mục tự tạo có tên + icon', async () => {
    const custom = { key: 'custom_thu-cung', label: 'Thú cưng', icon: 'paw', limit: 300_000, priority: 1 };
    const r = await request(app).post('/api/budget').set(H).send({ month, items: items([custom]) }).expect(200);
    expect(r.body.saved).toBe(true);
    expect(r.body.items.at(-1)).toMatchObject({ key: 'custom_thu-cung', label: 'Thú cưng', icon: 'paw', limit: 300_000 });

    const d = await request(app).get('/api/dashboard').set(H).expect(200);
    expect(d.body.totalLimit).toBe(3_100_000);
    expect(d.body.categories.find((c: { key: string }) => c.key === 'shopping')).toMatchObject({ limit: null, status: 'none' });

    const login = await request(app).post('/api/auth/login').send({ email: 'ha@example.com', password: 'abc123' }).expect(200);
    expect(login.body.has_budget).toBe(true);
  });

  it('nhãn và icon của danh mục mặc định do server quyết định', async () => {
    const r = await request(app)
      .post('/api/budget')
      .set(H)
      .send({ month, items: [{ key: 'food', label: 'Đổi tên', icon: 'gift', limit: 100_000, priority: 2 }] })
      .expect(200);
    expect(r.body.items[0]).toMatchObject({ label: 'Ăn uống', icon: 'utensils' });
  });

  it.each([
    ['không mục nào > 0', { month, items: [{ key: 'food', limit: null, priority: 2 }] }, 'Nhập ngân sách cho ít nhất 1 danh mục'],
    ['số âm', { month, items: [{ key: 'food', limit: -500_000, priority: 2 }] }, null],
    ['tháng đã qua', { month: previousMonth(month), items: items() }, 'Chỉ sửa được ngân sách từ tháng này trở đi'],
    ['key trùng', { month, items: [...items(), { key: 'food', limit: 1, priority: 2 }] }, 'Danh mục bị trùng'],
    ['tự tạo thiếu tên', { month, items: items([{ key: 'custom_x', limit: 1000, priority: 2 }]) }, 'Danh mục tự tạo cần có tên'],
    ['tên trùng', { month, items: items([{ key: 'custom_an-uong', label: 'ăn uống', limit: 1000, priority: 2 }]) }, 'Đã có danh mục cùng tên'],
  ])('400: %s', async (_name, body, message) => {
    const r = await request(app).post('/api/budget').set(H).send(body).expect(400);
    if (message) expect(r.body.error.message).toBe(message);
  });

  it('số âm báo đúng câu của US-02', async () => {
    const r = await request(app).post('/api/budget').set(H).send({ month, items: [{ key: 'food', limit: -500_000, priority: 2 }] }).expect(400);
    expect(r.body.error.fields['items.0.limit']).toBe('Vui lòng nhập số tiền hợp lệ.');
  });
});

describe('POST /api/transactions/seed-demo (FLOW 1.4 bước 3B)', () => {
  it('thêm giao dịch mẫu trong ngân sách, ghi chú "Dữ liệu mẫu"; lần 2 → 409', async () => {
    await request(app).post('/api/budget').set(H).send({ month, items: items() }).expect(200);
    const r = await request(app).post('/api/transactions/seed-demo').set(H).expect(201);
    expect(r.body.added).toBeGreaterThan(0);

    const d = await request(app).get('/api/dashboard').set(H);
    expect(d.body.totalSpent).toBeGreaterThan(0);
    for (const c of d.body.categories) {
      if (c.limit !== null) expect(c.spent).toBeLessThan(c.limit * 0.7); // mọi thanh còn xanh
      else expect(c.spent).toBe(0); // không rải vào mục chưa đặt ngân sách
    }
    await request(app).post('/api/transactions/seed-demo').set(H).expect(409);
  });
});

describe('danh mục có giao dịch nhưng chưa có ngân sách', () => {
  it('hiện tên tiếng Việt, không phải key', async () => {
    await request(app).post('/api/transactions').set(H).send({ amount: 45_000, category: 'food' }).expect(201);
    const d = await request(app).get('/api/dashboard').set(H);
    expect(d.body.categories[0]).toMatchObject({ key: 'food', label: 'Ăn uống', icon: 'utensils', limit: null, spent: 45_000 });
  });
});

describe('GET /api/dashboard?month= (US-01: chuyển xem tháng trước)', () => {
  const D = { 'x-demo-user': 'demo1' };
  it('tháng trước có số riêng, thêm chi hôm nay không làm đổi tháng trước', async () => {
    const prev = previousMonth(month);
    // Ngày 1: bữa lẩu 260.000đ "hôm qua" của seed demo1 thuộc tháng trước (tháng này vẫn đúng 1.760.000đ).
    const lateFood = todayVN().endsWith('-01') ? 260_000 : 0;
    const p0 = await request(app).get(`/api/dashboard?month=${prev}`).set(D).expect(200);
    expect(p0.body).toMatchObject({ month: prev, totalLimit: 6_300_000, totalSpent: 5_540_000 + lateFood });
    expect(p0.body.categories.find((c: { key: string }) => c.key === 'food')).toMatchObject({ spent: 1_850_000 + lateFood, hasAlert: false });

    await request(app).post('/api/transactions').set(D).send({ amount: 390_000, category: 'food' }).expect(201);
    const p1 = await request(app).get(`/api/dashboard?month=${prev}`).set(D);
    expect(p1.body.totalSpent).toBe(5_540_000 + lateFood);
    const now = await request(app).get('/api/dashboard').set(D);
    expect(now.body.month).toBe(month);
    expect(now.body.categories.find((c: { key: string }) => c.key === 'food').spent).toBe(2_150_000);
  });

  it('400 khi month sai định dạng', async () => {
    await request(app).get('/api/dashboard?month=2026-1').set(D).expect(400);
  });
});
