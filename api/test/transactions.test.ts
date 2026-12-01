import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { addDays, addMonths, currentMonthVN, firstDayOfMonth, todayVN } from '../src/lib/time';

describe('Lịch sử giao dịch: xem, sửa, xoá', () => {
  let built: ReturnType<typeof createApp>;
  let app: ReturnType<typeof createApp>['app'];
  const H = { 'x-demo-user': 'demo1' };
  const H2 = { 'x-demo-user': 'demo2' };
  const today = todayVN();
  const month = currentMonthVN();
  const first = firstDayOfMonth(month);
  beforeEach(() => {
    built = createApp({ cfg: loadConfig() });
    app = built.app;
  });

  const add = (body: Record<string, unknown>, h = H) => request(app).post('/api/transactions').set(h).send(body).expect(201);

  it('GET trả khoản chi tháng này, mới nhất trước, tổng khớp Tổng quan, có nhãn và icon danh mục', async () => {
    const r = await request(app).get('/api/transactions').set(H).expect(200);
    expect(r.body).toMatchObject({ month, editable: true });
    const dates = r.body.items.map((t: { date: string }) => t.date);
    expect(dates).toEqual([...dates].sort().reverse());
    const d = await request(app).get('/api/dashboard').set(H).expect(200);
    expect(r.body.total).toBe(d.body.totalSpent);
    const lau = r.body.items.find((t: { merchant: string | null }) => t.merchant === 'Lẩu Phan');
    if (addDays(today, -1) >= first) expect(lau).toMatchObject({ amount: 260_000, category: 'food', label: 'Ăn uống', icon: expect.any(String) });
  });

  it('tháng đã qua: editable = false; tháng tương lai hoặc quá 12 tháng: 400', async () => {
    const prev = addMonths(month, -1);
    const r = await request(app).get(`/api/transactions?month=${prev}`).set(H).expect(200);
    expect(r.body.editable).toBe(false);
    expect(r.body.items.length).toBeGreaterThan(0);
    expect(r.body.items.every((t: { date: string }) => t.date.startsWith(prev))).toBe(true);
    await request(app).get(`/api/transactions?month=${addMonths(month, 1)}`).set(H).expect(400);
    await request(app).get(`/api/transactions?month=${addMonths(month, -13)}`).set(H).expect(400);
  });

  it('PATCH đổi số tiền, danh mục, ghi chú; chuỗi rỗng xoá tên nơi; Tổng quan cập nhật', async () => {
    const t = await add({ amount: 50_000, category: 'other', merchant: 'Quà', description: 'Sinh nhật' });
    const before = await request(app).get('/api/dashboard').set(H).expect(200);
    const r = await request(app).patch(`/api/transactions/${t.body.transaction.id}`).set(H).send({ amount: 70_000, category: 'entertainment', merchant: '' }).expect(200);
    expect(r.body.transaction).toMatchObject({ amount: 70_000, category: 'entertainment' });
    const saved = await built.deps.repo.getTransaction('u_demo1', t.body.transaction.id);
    expect(saved).toMatchObject({ merchant: null, description: 'Sinh nhật', date: today });
    const after = await request(app).get('/api/dashboard').set(H).expect(200);
    const spent = (b: typeof before.body, k: string) => b.categories.find((c: { key: string }) => c.key === k).spent;
    expect(spent(after.body, 'other')).toBe(spent(before.body, 'other') - 50_000);
    expect(spent(after.body, 'entertainment')).toBe(spent(before.body, 'entertainment') + 70_000);
  });

  it('PATCH làm danh mục vượt → trả cảnh báo như khi thêm', async () => {
    const t = await add({ amount: 10_000, category: 'food' });
    const r = await request(app).patch(`/api/transactions/${t.body.transaction.id}`).set(H).send({ amount: 400_000 }).expect(200);
    expect(r.body.alert).toMatchObject({ category: 'food', level: 'over', excess: 160_000 }); // 1.760.000 + 400.000 − 2.000.000
  });

  it('PATCH 400 khi ngày trước 3 ngày cuối tháng trước, ngày tương lai hoặc số tiền không hợp lệ', async () => {
    const t = await add({ amount: 10_000, category: 'food' });
    const url = `/api/transactions/${t.body.transaction.id}`;
    await request(app).patch(url).set(H).send({ date: addDays(today, 1) }).expect(400);
    await request(app).patch(url).set(H).send({ date: addDays(first, -4) }).expect(400);
    // Ghi bù: 3 ngày cuối tháng trước vẫn chọn được (QC 01/12 S20)
    await request(app).patch(url).set(H).send({ date: addDays(first, -3) }).expect(200);
    await request(app).patch(url).set(H).send({ amount: 0 }).expect(400);
  });

  it('khoản của tháng đã qua (trước 3 ngày cuối) không sửa, không xoá được', async () => {
    const prev = addMonths(month, -1);
    const items = (await request(app).get(`/api/transactions?month=${prev}`).set(H).expect(200)).body.items as { id: string; date: string }[];
    const old = items.find((t) => t.date < addDays(first, -3))!;
    const r = await request(app).patch(`/api/transactions/${old.id}`).set(H).send({ amount: 1_000 }).expect(400);
    expect(r.body.error.code).toBe('invalid_date');
    await request(app).delete(`/api/transactions/${old.id}`).set(H).expect(400);
  });

  it('DELETE xoá khoản chi, xoá lần hai 404; id sai định dạng 404', async () => {
    const t = await add({ amount: 33_000, category: 'transport' });
    await request(app).delete(`/api/transactions/${t.body.transaction.id}`).set(H).expect(204);
    await request(app).delete(`/api/transactions/${t.body.transaction.id}`).set(H).expect(404);
    await request(app).delete('/api/transactions/not-a-uuid').set(H).expect(404);
    const r = await request(app).get('/api/transactions').set(H).expect(200);
    expect(r.body.items.some((x: { id: string }) => x.id === t.body.transaction.id)).toBe(false);
  });

  it('không sửa, không xoá được khoản của người khác', async () => {
    const t = await add({ amount: 12_000, category: 'food' }, H2);
    await request(app).patch(`/api/transactions/${t.body.transaction.id}`).set(H).send({ amount: 1_000 }).expect(404);
    await request(app).delete(`/api/transactions/${t.body.transaction.id}`).set(H).expect(404);
    expect(await built.deps.repo.getTransaction('u_demo2', t.body.transaction.id)).toMatchObject({ amount: 12_000 });
  });

  it('401 khi chưa đăng nhập', async () => {
    await request(app).get('/api/transactions').expect(401);
  });
});
