import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import type { TransactionRow } from '../src/data/types';
import { guessBankEvent, simulateBankWindow } from '../src/services/bankFeed';

// #14 (Linh 02/12): khoản từ ngân hàng liên kết chưa phân loại
const tx = (amount: number, category: string, i = 0): TransactionRow =>
  ({ id: `t${amount}${category}${i}`, userId: 'u', amount, category, merchant: null, date: '2026-11-20', description: null, isIncome: false, createdAt: '2026-11-20T00:00:00Z' }) as TransactionRow;
const BUDGETS = [
  { key: 'food', label: 'Ăn uống' },
  { key: 'transport', label: 'Di chuyển' },
] as never[];

describe('đoán mục chi cho một lần số dư giảm', () => {
  const history = [tx(45_000, 'food', 1), tx(45_000, 'food', 2), tx(47_000, 'transport'), tx(30_000, 'transport', 1), tx(30_000, 'transport', 2), tx(30_000, 'transport', 3)];
  it('số tiền gần các khoản cũ → mục chiếm nhiều nhất, kèm độ chắc', () => {
    const g = guessBankEvent(45_000, history, BUDGETS);
    expect(g.guess).toEqual({ category: 'food', label: 'Ăn uống', confidence: 0.67 });
    expect(g.hint).toMatch(/Giống 2 lần chi Ăn uống/);
  });
  it('không gần khoản nào → thử hai số hay chi cộng lại, tổng các phần đúng bằng số tiền', () => {
    const g = guessBankEvent(75_000, history, BUDGETS);
    expect(g.guess).toBeNull();
    expect(g.parts!.reduce((s, p) => s + p.amount, 0)).toBe(75_000);
    expect(g.hint).toMatch(/^Có thể gồm 2 khoản/);
  });
  it('không đoán được → nói thật, không bịa', () => {
    const g = guessBankEvent(9_999_000, history, BUDGETS);
    expect(g).toMatchObject({ guess: null, parts: null });
  });
});

describe('mô phỏng một cửa sổ đồng bộ', () => {
  const link = { id: 'l1', userId: 'u', bankCode: 'VCB', last4: '1234' };
  const history = [tx(45_000, 'food'), tx(120_000, 'shopping'), tx(1_150_000, 'bills')];
  it('cùng seed cùng kết quả; không dùng hóa đơn cố định; mỗi dòng có khoảng thời gian', () => {
    const a = simulateBankWindow(link, history, '2026-12-02T01:00:00Z', '2026-12-02T07:00:00Z', 's1');
    expect(simulateBankWindow(link, history, '2026-12-02T01:00:00Z', '2026-12-02T07:00:00Z', 's1')).toEqual(a);
    for (const e of a) {
      expect(e.amount % 1000).toBe(0);
      expect(e.windowFrom).toBe('2026-12-02T01:00:00Z');
      expect(e.date).toBe('2026-12-02');
    }
    const all = Array.from({ length: 40 }, (_, i) => simulateBankWindow(link, history, '2026-12-02T01:00:00Z', '2026-12-02T07:00:00Z', `s${i}`)).flat();
    expect(all.some((e) => e.direction === 'out')).toBe(true);
    expect(all.every((e) => e.amount < 1_150_000 * 3)).toBe(true);
  });
  it('tiền về chỉ từ người đang nợ trong chia tiền', () => {
    const all = Array.from({ length: 40 }, (_, i) => simulateBankWindow(link, history, 'a', '2026-12-02T07:00:00Z', `x${i}`, [{ name: 'Lan', owed: 120_000, code: 'AB12' }])).flat();
    const ins = all.filter((e) => e.direction === 'in');
    expect(ins.length).toBeGreaterThan(0);
    expect(ins.every((e) => e.amount === 120_000 && e.senderName === 'LAN' && e.memo === 'AB12 tra tien')).toBe(true);
  });
});

describe('API /bank', () => {
  async function demo() {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg: loadConfig(), repo });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    const me = (await request(app).get('/api/me').set(H)).body;
    const userId: string = me.id ?? me.user?.id;
    return { app, repo, H, userId };
  }

  it('chưa liên kết ngân hàng → banks 0, không sinh gì', async () => {
    const { app, H } = await demo();
    const r = (await request(app).post('/api/bank/sync').set(H).expect(200)).body;
    expect(r).toMatchObject({ enabled: true, banks: 0, added: [], pending_count: 0 });
  });

  it('tài khoản thật: không mô phỏng', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const reg = await request(app).post('/api/auth/register').send({ name: 'Minh', email: 'minh.bank@example.com', password: 'Matkhau#2026x' }).expect(201);
    const r = (await request(app).post('/api/bank/sync').set({ Authorization: `Bearer ${reg.body.token}` }).expect(200)).body;
    expect(r.enabled).toBe(false);
  });

  it('đồng bộ lần đầu nhìn lùi 6 giờ; lần ngay sau đó không sinh thêm', async () => {
    const { app, repo, H, userId } = await demo();
    await repo.addBankLink({ userId, bankCode: 'VCB', last4: '1234' });
    const first = (await request(app).post('/api/bank/sync').set(H).expect(200)).body;
    expect(first.banks).toBe(1);
    expect(first.added.filter((e: { direction: string }) => e.direction === 'out').length).toBeGreaterThanOrEqual(1);
    for (const e of first.added) expect(Date.parse(e.window_to) - Date.parse(e.window_from)).toBeGreaterThan(5 * 3600_000);
    const again = (await request(app).post('/api/bank/sync').set(H).expect(200)).body;
    expect(again.added).toEqual([]);
  });

  async function withEvent(amount = 75_000) {
    const ctx = await demo();
    const link = await ctx.repo.addBankLink({ userId: ctx.userId, bankCode: 'TCB', last4: '9876' });
    const [e] = await ctx.repo.bankFeed.addBankEvents([
      { userId: ctx.userId, bankLinkId: link.id, bankCode: 'TCB', last4: '9876', amount, direction: 'out', windowFrom: '2026-12-02T01:00:00Z', windowTo: '2026-12-02T07:00:00Z', date: '2026-12-02', senderName: null, memo: null },
    ]);
    return { ...ctx, e: e! };
  }

  it('danh sách chờ có gợi ý và đếm', async () => {
    const { app, H, e } = await withEvent();
    const r = (await request(app).get('/api/bank/events?status=pending').set(H).expect(200)).body;
    expect(r.pending_count).toBe(1);
    expect(r.events[0]).toMatchObject({ id: e.id, bankShort: 'Techcombank', last4: '9876', amount: 75_000, status: 'pending' });
    expect(typeof r.events[0].hint).toBe('string');
  });

  it('tách một lần giảm thành 2 khoản chi; tổng phải đúng; không phân loại hai lần', async () => {
    const { app, H, e } = await withEvent();
    const bad = await request(app).post(`/api/bank/events/${e.id}/classify`).set(H).send({ items: [{ amount: 50_000, category: 'food' }] }).expect(400);
    expect(bad.body.error.code).toBe('amount_mismatch');
    const ok = (
      await request(app)
        .post(`/api/bank/events/${e.id}/classify`)
        .set(H)
        .send({ items: [{ amount: 45_000, category: 'food', description: 'Cơm trưa' }, { amount: 30_000, category: 'transport' }] })
        .expect(201)
    ).body;
    expect(ok.transaction_ids).toHaveLength(2);
    expect(ok.event.status).toBe('classified');
    expect(ok.pending_count).toBe(0);
    const again = await request(app).post(`/api/bank/events/${e.id}/classify`).set(H).send({ items: [{ amount: 75_000, category: 'food' }] }).expect(409);
    expect(again.body.error.code).toBe('already_resolved');
    const txns = (await request(app).get('/api/transactions').set(H).expect(200)).body;
    const list = Array.isArray(txns) ? txns : (txns.items ?? txns.transactions);
    expect(list.filter((t: { merchant: string | null }) => t.merchant === 'Techcombank •••• 9876')).toHaveLength(2);
  });

  it('bỏ qua (chuyển giữa tài khoản của mình) không ghi khoản chi', async () => {
    const { app, H, e } = await withEvent();
    const r = (await request(app).post(`/api/bank/events/${e.id}/skip`).set(H).send({ reason: 'own_transfer' }).expect(200)).body;
    expect(r).toMatchObject({ event: { status: 'skipped' }, pending_count: 0 });
    await request(app).post(`/api/bank/events/${e.id}/skip`).set(H).send({ reason: 'own_transfer' }).expect(409);
  });

  it('không xem hay sửa được dòng của người khác', async () => {
    const { app, e } = await withEvent();
    const other = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H2 = { Authorization: `Bearer ${other.body.token}` };
    await request(app).post(`/api/bank/events/${e.id}/skip`).set(H2).send({ reason: 'own_transfer' }).expect(404);
    expect((await request(app).get('/api/bank/events').set(H2).expect(200)).body.events).toEqual([]);
  });
});
