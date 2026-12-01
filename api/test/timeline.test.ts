import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import type { BudgetRow, TransactionRow } from '../src/data/types';
import { addDays, cycleOf, todayVN, weekdayOf } from '../src/lib/time';
import { projectBudgets } from '../src/services/spendSim';
import { categoriesForHour, generateDays, isTimelineUser, liveTransaction } from '../src/services/timeline';

const tx = (date: string, amount: number, category: TransactionRow['category'], merchant: string | null = null, isIncome = false): TransactionRow => ({
  id: `${date}-${amount}-${category}`,
  userId: 'u',
  amount,
  category,
  merchant,
  date,
  description: null,
  isIncome,
});

/** 8 tuần lịch sử: thứ Bảy ăn lẩu 400k, ngày thường cà phê 40k, Chủ nhật không chi; tiền điện ngày 5, lương ngày 1. */
function history(to: string): TransactionRow[] {
  const out: TransactionRow[] = [];
  for (let i = 1; i <= 70; i++) {
    const d = addDays(to, -i + 1);
    const wd = weekdayOf(d);
    if (wd === 6) out.push(tx(d, 400_000, 'food', 'Lẩu'));
    else if (wd !== 0) out.push(tx(d, 40_000, 'food', 'Cà phê'));
    if (d.endsWith('-05')) out.push(tx(d, 900_000, 'bills', 'EVN điện'));
    if (d.endsWith('-01')) out.push(tx(d, 15_000_000, 'other', 'Lương', true));
  }
  return out;
}

describe('generateDays: bù ngày theo nhịp của chính người dùng', () => {
  const end = '2026-11-30';
  const h = history(end);
  const days = generateDays(h, '2026-12-01', '2026-12-14', 'u');

  it('giữ nhịp theo thứ: thứ Bảy là lẩu, Chủ nhật không chi, ngày thường cà phê', () => {
    for (let d = '2026-12-01'; d <= '2026-12-14'; d = addDays(d, 1)) {
      const flex = days.filter((t) => t.date === d && !t.isIncome && t.category === 'food');
      const wd = weekdayOf(d);
      if (wd === 0) expect(flex).toEqual([]);
      else if (wd === 6) expect(flex.map((t) => t.merchant)).toEqual(['Lẩu']);
      else expect(flex.map((t) => t.merchant)).toEqual(['Cà phê']);
    }
  });

  it('số tiền xê dịch trong ±15%, làm tròn nghìn, không bịa nơi chi', () => {
    for (const t of days.filter((x) => x.merchant === 'Lẩu')) {
      expect(t.amount).toBeGreaterThanOrEqual(340_000);
      expect(t.amount).toBeLessThanOrEqual(460_000);
      expect(t.amount % 1000).toBe(0);
    }
    const known = new Set(h.map((t) => t.merchant));
    expect(days.every((t) => known.has(t.merchant))).toBe(true);
  });

  it('khoản định kỳ lặp đúng ngày của tháng trước, giữ nguyên số tiền', () => {
    expect(days.filter((t) => t.category === 'bills')).toEqual([expect.objectContaining({ date: '2026-12-05', amount: 900_000, merchant: 'EVN điện' })]);
    expect(days.filter((t) => t.isIncome)).toEqual([expect.objectContaining({ date: '2026-12-01', amount: 15_000_000 })]);
  });

  it('cùng seed cùng kết quả, khác seed thì số tiền khác', () => {
    expect(generateDays(h, '2026-12-01', '2026-12-14', 'u')).toEqual(days);
    const other = generateDays(h, '2026-12-01', '2026-12-14', 'v');
    expect(other.map((t) => t.amount)).not.toEqual(days.map((t) => t.amount));
  });

  it('không có lịch sử thì không sinh gì', () => {
    expect(generateDays([], '2026-12-01', '2026-12-07', 'u')).toEqual([]);
  });
});

describe('liveTransaction: khoản chi theo khung giờ', () => {
  const today = '2026-12-01';
  const h = [...history('2026-11-30'), tx('2026-11-20', 250_000, 'entertainment', 'Rạp phim'), tx('2026-11-21', 60_000, 'transport', 'Xe ôm')];

  it('trưa là ăn uống, tối có thể là giải trí', () => {
    expect(categoriesForHour(12)).toEqual(['food']);
    for (let i = 0; i < 20; i++) expect(liveTransaction(h, today, 12, `s${i}`)!.category).toBe('food');
    const evening = new Set(Array.from({ length: 40 }, (_, i) => liveTransaction(h, today, 21, `e${i}`)!.category));
    expect([...evening].every((c) => ['food', 'entertainment', 'shopping'].includes(c))).toBe(true);
  });

  it('ghi vào hôm nay, không lấy hoá đơn hay thu nhập làm mẫu', () => {
    for (let i = 0; i < 30; i++) {
      const t = liveTransaction(h, today, 3, `n${i}`)!;
      expect(t.date).toBe(today);
      expect(t.isIncome).toBe(false);
      expect(t.category).not.toBe('bills');
    }
  });

  it('không lấy khoản chuyển khoản cho người quen làm mẫu', () => {
    const only = [tx('2026-11-28', 45_000, 'food', 'TRAN THI MAI · Vietcombank •••• 1234'), tx('2026-11-27', 35_000, 'food', 'Cơm tấm')];
    for (let i = 0; i < 20; i++) expect(liveTransaction(only, today, 12, `t${i}`)!.merchant).toBe('Cơm tấm');
  });

  it('chưa có lịch sử thì không sinh', () => {
    expect(liveTransaction([], today, 12, 'x')).toBeNull();
  });
});

describe('API /timeline', () => {
  const H = { 'x-demo-user': 'demo1' };
  const mk = () => {
    const repo = new MemoryRepo();
    return { repo, app: createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo }).app };
  };

  it('tài khoản thật: sync không làm gì, tick bị 403', async () => {
    expect(isTimelineUser({ demoTemplate: null, passwordHash: 'x' })).toBe(false);
    expect(isTimelineUser({ demoTemplate: 'demo1', passwordHash: null })).toBe(true);
    const { app } = mk();
    const reg = await request(app).post('/api/auth/register').send({ name: 'Lan', email: 'lan.timeline@test.com', password: 'secret12' }).expect(201);
    const A = { authorization: `Bearer ${reg.body.token}` };
    expect((await request(app).post('/api/timeline/sync').set(A).expect(200)).body).toMatchObject({ enabled: false, added: 0 });
    await request(app).post('/api/timeline/tick').set(A).expect(403);
  });

  it('sync lần hai trong ngày không sinh trùng; mốc dời lùi ngày thì bù đúng các ngày thiếu', async () => {
    const { app, repo } = mk();
    const today = todayVN();
    // Giả như lần trước đồng bộ tới 5 ngày trước.
    await repo.advanceTimeline('u_demo1', addDays(today, -6));
    const before = (await repo.listTransactions('u_demo1', addDays(today, -5), addDays(today, -1))).length;
    const first = (await request(app).post('/api/timeline/sync').set(H).expect(200)).body;
    expect(first).toMatchObject({ enabled: true, from: addDays(today, -5), through: addDays(today, -1) });
    expect(first.added).toBeGreaterThan(0);
    const after = (await repo.listTransactions('u_demo1', addDays(today, -5), addDays(today, -1))).length;
    expect(after - before).toBe(first.added);
    expect((await request(app).post('/api/timeline/sync').set(H).expect(200)).body).toMatchObject({ enabled: true, added: 0 });
  });

  it('hai sync đồng thời chỉ một bên sinh', async () => {
    const { app, repo } = mk();
    await repo.advanceTimeline('u_demo1', addDays(todayVN(), -4));
    const rs = await Promise.all([1, 2, 3].map(() => request(app).post('/api/timeline/sync').set(H).expect(200)));
    expect(rs.filter((r) => r.body.added > 0)).toHaveLength(1);
  });

  it('tick ghi một khoản hôm nay rồi chặn tick dồn trong 8 giây', async () => {
    const { app } = mk();
    const r = await request(app).post('/api/timeline/tick').set(H).expect(201);
    expect(r.body.transaction).toMatchObject({ date: todayVN(), label: expect.any(String) });
    expect(r.body.message).toMatch(/^Vừa có khoản .+đ/);
    const again = await request(app).post('/api/timeline/tick').set(H).expect(200);
    expect(again.body).toEqual({ transaction: null, message: null });
  });
});

describe('projectBudgets: hạn mức kỳ tới theo dòng thời gian', () => {
  const cycle = cycleOf(1);
  const b = (key: BudgetRow['key'], limit: number | null): BudgetRow => ({ key, label: key === 'food' ? 'Ăn uống' : key, icon: 'tag', limit, priority: 2 });
  const cur = [b('food', 3_000_000), b('shopping', 1_000_000), b('bills', 1_200_000), b('transport', null)];
  // 3 kỳ trước: ăn uống 3,3tr / 3,5tr / 3,4tr (vượt), mua sắm 500k / 600k / 700k (dưới), hoá đơn 2tr.
  const txns: TransactionRow[] = [
    ['2026-09-10', 3_300_000, 'food'],
    ['2026-10-10', 3_500_000, 'food'],
    ['2026-11-10', 3_400_000, 'food'],
    ['2026-09-12', 500_000, 'shopping'],
    ['2026-10-12', 600_000, 'shopping'],
    ['2026-11-12', 700_000, 'shopping'],
    ['2026-11-05', 2_000_000, 'bills'],
  ].map(([d, a, c]) => tx(d as string, a as number, c as TransactionRow['category']));

  it('theo trung vị chi thực tế, kẹp ±20%, giữ chi cố định và danh mục chưa đặt', () => {
    const r = projectBudgets(cur, txns, cycle, '2026-12-01', '2026-08-01');
    const lim = Object.fromEntries(r.budgets.map((x) => [x.key, x.limit]));
    expect(lim).toEqual({ food: 3_400_000, shopping: 800_000, bills: 1_200_000, transport: null });
    expect(r.note).toMatch(/3 kỳ gần nhất: Ăn uống lên 3,4tr, shopping xuống 800k/);
  });

  it('không có lịch sử các kỳ trước thì giữ nguyên hạn mức kỳ này', () => {
    expect(projectBudgets(cur, [tx('2026-11-30', 50_000, 'food')], cycle, '2026-12-01', '2026-11-25')).toEqual({ budgets: cur, note: null });
  });

  it('API: kỳ tới chưa đặt → projected kèm câu giải thích; kỳ này → set', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo });
    const H = { 'x-demo-user': 'demo1' };
    const now = (await request(app).post('/api/simulate/model').set(H).send({ target: 'current' }).expect(200)).body;
    expect(now).toMatchObject({ budgetSource: 'set', budgetNote: null });
    const next = (await request(app).post('/api/simulate/model').set(H).send({ target: 'next' }).expect(200)).body;
    expect(next.budgetSource).toBe('projected');
    expect(next.budgetNote).toMatch(/^Kỳ tới chưa đặt ngân sách/);
  });
});
