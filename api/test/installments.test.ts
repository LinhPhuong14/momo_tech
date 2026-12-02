import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { BudgetRow } from '../src/data/types';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays, addMonths, cycleOf, todayVN } from '../src/lib/time';
import { ensureInstallmentsDue, installmentDueIn, installmentSchedule, moveIntoBills, prefillWithInstallments, returnFromBills } from '../src/services/installment';
import { itemTitle } from '../src/chat/installmentReply';

// #14 mục 3 (Linh 02/12): trả góp mô phỏng, mỗi kỳ thành Hóa đơn và trừ vào ngân sách tháng đó
const row = (key: BudgetRow['key'], limit: number | null): BudgetRow => ({ key, label: key, icon: 'tag', limit, priority: 2 });
const cycle = cycleOf(1);

describe('chuyển kỳ trả góp vào Hóa đơn', () => {
  it('lấy từ các mục linh hoạt theo tỉ lệ, tròn nghìn, tổng đúng bằng kỳ trả', () => {
    const rows = [row('food', 3_000_000), row('transport', 1_000_000), row('shopping', 2_000_000), row('bills', 1_000_000)];
    const { rows: out, moved } = moveIntoBills(rows, 900_000);
    expect(moved).toBe(900_000);
    const by = Object.fromEntries(out.map((r) => [r.key, r.limit]));
    expect(by.bills).toBe(1_900_000);
    expect(by.transport).toBe(850_000);
    expect(by.shopping).toBe(1_700_000);
    expect(by.food).toBe(2_550_000);
    expect(rows[0]!.limit).toBe(3_000_000); // không sửa bản gốc
    // Trả lại khi hết trả góp
    const back = moveIntoBills(out, -900_000).rows;
    expect(Object.fromEntries(back.map((r) => [r.key, r.limit]))).toEqual({ food: 3_000_000, transport: 1_000_000, shopping: 2_000_000, bills: 1_000_000 });
  });

  it('không mục nào xuống dưới 10.000đ; Hóa đơn chưa đặt thì bắt đầu theo dõi bằng kỳ trả', () => {
    const { rows: out, moved } = moveIntoBills([row('food', 100_000), row('bills', null)], 500_000);
    expect(moved).toBe(90_000);
    expect(out.find((r) => r.key === 'food')!.limit).toBe(10_000);
    expect(out.find((r) => r.key === 'bills')!.limit).toBe(90_000);
  });

  it('tháng chưa lưu: chỉ chuyển phần chênh giữa hai tháng; hết trả góp thì trả lại', () => {
    const plan = { id: 'x', userId: 'u', title: 'Laptop', total: 9_000_000, months: 3, category: 'shopping' as const, purchaseDate: '2026-10-15', merchant: null, fromTransaction: false, paidCount: 0, paymentTxIds: [], budgetMoves: {}, createdAt: '', canceledAt: null };
    expect(installmentSchedule(9_000_000, 3, '2026-10-15', cycle).map((p) => p.due)).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
    expect(installmentDueIn([plan], cycle, '2026-12')).toBe(3_000_000);
    const nov = [row('food', 5_000_000), row('bills', 4_000_000)]; // tháng 11 đã chứa kỳ 1
    expect(prefillWithInstallments(nov, [plan], cycle, '2026-12').rows.find((r) => r.key === 'bills')!.limit).toBe(4_000_000);
    const jan = [row('food', 2_000_000), row('bills', 4_000_000)];
    const feb = prefillWithInstallments(jan, [plan], cycle, '2027-02');
    expect(feb.due).toBe(0);
    expect(Object.fromEntries(feb.rows.map((r) => [r.key, r.limit]))).toEqual({ food: 5_000_000, bills: 1_000_000 });
    // Đã huỷ sau kỳ 1: các kỳ sau không tính
    expect(installmentDueIn([{ ...plan, paidCount: 1, canceledAt: '2026-11-20T00:00:00Z' }], cycle, '2026-12')).toBe(0);
  });
});

async function setup() {
  const repo = new MemoryRepo();
  const { app } = createApp({ cfg: loadConfig(), repo });
  const reg = await request(app).post('/api/auth/register').send({ name: 'Linh', email: `ins${Math.random()}@example.com`, password: 'matkhau1' }).expect(201);
  const H = { Authorization: `Bearer ${reg.body.token}` };
  const userId = (await request(app).get('/api/me').set(H)).body.id as string;
  const today = todayVN();
  const month = cycle.of(today);
  await request(app)
    .post('/api/budget')
    .set(H)
    .send({ month, items: [{ key: 'food', limit: 3_000_000, priority: 3 }, { key: 'shopping', limit: 500_000, priority: 1 }, { key: 'bills', limit: 1_000_000, priority: 3 }] })
    .expect(200);
  return { app, repo, H, userId, today, month };
}

describe('API trả góp', () => {
  it('mua hôm nay: tháng này giữ nguyên, tháng sau điền sẵn đã trừ kỳ trả và có câu giải thích', async () => {
    const { app, H, month } = await setup();
    const created = (await request(app).post('/api/installments').set(H).send({ title: 'Laptop', total: 9_000_000, months: 3 }).expect(201)).body;
    expect(created.payments).toHaveLength(3);
    expect(created.payments.every((p: { status: string }) => p.status === 'upcoming')).toBe(true);
    expect(created.next.amount).toBe(3_000_000);
    const list = (await request(app).get('/api/installments').set(H).expect(200)).body;
    expect(list.this_period.amount).toBe(0);
    expect(list.next_period).toEqual({ month: addMonths(month, 1), amount: 3_000_000 });
    const cur = (await request(app).get('/api/budget').set(H).expect(200)).body;
    expect(cur.items.find((i: { key: string }) => i.key === 'bills').limit).toBe(1_000_000);
    const next = (await request(app).get(`/api/budget?month=${addMonths(month, 1)}`).set(H).expect(200)).body;
    expect(next.saved).toBe(false);
    expect(next.items.find((i: { key: string }) => i.key === 'bills').limit).toBe(4_000_000);
    expect(next.installment_note).toContain('3.000.000đ');
  });

  it('mua từ tháng trước: kỳ đã tới hạn ghi thành Hóa đơn đúng một lần dù đọc song song', async () => {
    const { app, repo, H, userId, today } = await setup();
    const bought = addDays(cycle.start(cycle.of(today)), -10);
    await request(app).post('/api/installments').set(H).send({ title: 'Điện thoại', total: 6_000_000, months: 6, purchase_date: bought }).expect(201);
    await Promise.all([1, 2, 3].map(() => request(app).get('/api/installments').set(H).expect(200)));
    await ensureInstallmentsDue(repo, userId, cycle, today);
    const txs = (await repo.listTransactions(userId, addDays(today, -70), today)).filter((t) => t.description?.startsWith('Trả góp'));
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ category: 'bills', amount: 1_000_000, date: cycle.start(cycle.of(today)), description: 'Trả góp Điện thoại kỳ 1/6' });
    const list = (await request(app).get('/api/installments').set(H)).body;
    expect(list.installments[0].paid).toBe(1_000_000);
    expect(list.installments[0].remaining).toBe(5_000_000);
    // Tháng sau: kỳ 2 tự ghi khi tới hạn
    await ensureInstallmentsDue(repo, userId, cycle, cycle.start(addMonths(cycle.of(today), 1)));
    expect((await repo.installments.listInstallments(userId))[0]!.paidCount).toBe(2);
  });

  it('chuyển khoản chi vừa ghi sang trả góp; huỷ khi chưa trả kỳ nào thì ghi lại khoản chi', async () => {
    const { app, repo, H, userId, today } = await setup();
    const tx = (await request(app).post('/api/transactions').set(H).send({ amount: 12_000_000, category: 'shopping', description: 'Tủ lạnh', confirm_large: true }).expect(201)).body.transaction;
    const plan = (await request(app).post('/api/installments').set(H).send({ transaction_id: tx.id, months: 6 }).expect(201)).body;
    expect(plan).toMatchObject({ title: 'Tủ lạnh', total: 12_000_000, category: 'shopping', purchase_date: today });
    expect(await repo.getTransaction(userId, tx.id)).toBeNull();
    const c = (await request(app).delete(`/api/installments/${plan.id}`).set(H).expect(200)).body;
    expect(c.installment.canceled).toBe(true);
    expect(c.installment.payments.every((p: { status: string }) => p.status === 'canceled')).toBe(true);
    const back = await repo.getTransaction(userId, c.restored_transaction_id);
    expect(back).toMatchObject({ amount: 12_000_000, category: 'shopping', description: 'Tủ lạnh' });
    expect((await request(app).delete(`/api/installments/${plan.id}`).set(H).expect(409)).body.error.code).toBe('already_canceled');
  });

  it('kiểm đầu vào', async () => {
    const { app, H } = await setup();
    const post = (b: object) => request(app).post('/api/installments').set(H).send(b);
    expect((await post({ title: 'A', total: 9_000_000, months: 1 }).expect(400)).body.error.code).toBe('months_out_of_range');
    expect((await post({ title: 'A', total: 50_000, months: 3 }).expect(400)).body.error.code).toBe('too_small');
    expect((await post({ title: 'A', total: 900_000, months: 3, purchase_date: addDays(todayVN(), 1) }).expect(400)).body.error.code).toBe('invalid_input');
    await post({ transaction_id: '00000000-0000-4000-8000-000000000000', months: 3 }).expect(404);
    const bill = (await request(app).post('/api/transactions').set(H).send({ amount: 500_000, category: 'bills', description: 'Tiền điện' }).expect(201)).body.transaction;
    expect((await post({ transaction_id: bill.id, months: 3 }).expect(400)).body.error.code).toBe('not_convertible');
  });
});

describe('trợ lý', () => {
  it('"vừa mua … trả góp 6 tháng" trả bản nháp để bấm Lưu', async () => {
    const { app, H } = await setup();
    const b = (await request(app).post('/api/chat').set(H).send({ message: 'mình vừa mua iPhone 16 18tr trả góp 6 tháng', session_id: 's1' }).expect(200)).body;
    expect(b.installment_draft).toMatchObject({ title: 'iPhone 16', total: 18_000_000, months: 6, per_month: 3_000_000 });
    expect(b.reply).toContain('Lưu lịch trả góp');
    // Còn đang cân nhắc thì không có bản nháp
    const ask = (await request(app).post('/api/chat').set(H).send({ message: 'nếu mua laptop 18tr trả góp 6 tháng thì sao', session_id: 's2' }).expect(200)).body;
    expect(ask.installment_draft).toBeUndefined();
  });

  it('tên món đọc từ câu', () => {
    expect(itemTitle('vừa mua iPhone 16 18tr trả góp 6 tháng')).toBe('iPhone 16');
    expect(itemTitle('mới chốt cái tủ lạnh 12tr, trả góp 12 tháng')).toBe('Tủ lạnh');
    expect(itemTitle('trả góp 6 tháng 18tr')).toBeNull();
  });

  it('khoản đồ lớn làm mục chi vượt: một câu gợi ý trả góp (minh hoạ); khoản nhỏ hoặc ăn uống thì không', async () => {
    const { app, H } = await setup();
    const chat = (m: string) => request(app).post('/api/chat').set(H).send({ message: m, session_id: `c${Math.random()}` }).expect(200).then((r) => r.body.reply as string);
    expect(await chat('mua tai nghe 2tr')).toContain('trả góp 3 tháng thì mỗi kỳ khoảng 666.000đ (minh hoạ, chưa tính phí)');
    expect(await chat('mua áo 300k')).not.toContain('trả góp');
    expect(await chat('ăn nhà hàng 4tr')).not.toContain('trả góp');
  });
});

describe('huỷ trả góp trả lại đúng phần đã chuyển (QC 02/12 vòng 6 A5)', () => {
  it('kỳ lớn hơn ngân sách linh hoạt: huỷ thì ngân sách các tháng đã lưu về đúng như cũ', async () => {
    const { app, H, month } = await setup();
    const next = addMonths(month, 1);
    const items = [{ key: 'food', limit: 3_000_000, priority: 3 }, { key: 'shopping', limit: 500_000, priority: 1 }, { key: 'bills', limit: 1_000_000, priority: 3 }];
    await request(app).post('/api/budget').set(H).send({ month: next, items }).expect(200);
    const limits = async () =>
      Object.fromEntries(((await request(app).get(`/api/budget?month=${next}`).set(H).expect(200)).body.items as { key: string; limit: number | null }[]).filter((i) => i.limit !== null).map((i) => [i.key, i.limit]));
    const before = await limits();
    // 30 triệu / 3 tháng = 10 triệu một kỳ, ngân sách linh hoạt chỉ 3,5 triệu: chỉ chuyển được tới mức sàn
    const plan = (await request(app).post('/api/installments').set(H).send({ title: 'Xe máy', total: 30_000_000, months: 3 }).expect(201)).body;
    const during = await limits();
    expect(during.food).toBe(10_000);
    expect(during.shopping).toBe(10_000);
    expect(during.bills).toBe(1_000_000 + 3_480_000);
    await request(app).delete(`/api/installments/${plan.id}`).set(H).expect(200);
    expect(await limits()).toEqual(before);
  });

  it('trả lại không quá phần Hóa đơn đang có', () => {
    const rows = [
      { key: 'food', label: 'Ăn uống', icon: '', limit: 1_000_000, priority: 2 },
      { key: 'bills', label: 'Hóa đơn', icon: '', limit: 200_000, priority: 3 },
    ] as Parameters<typeof moveIntoBills>[0];
    const r = moveIntoBills(rows, -1_000_000);
    expect(r.rows.map((x) => x.limit)).toEqual([1_200_000, null]);
    expect(returnFromBills(rows, { food: 500_000 }).map((x) => x.limit)).toEqual([1_200_000, null]);
  });
});
