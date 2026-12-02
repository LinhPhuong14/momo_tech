import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { buildFinanceContext } from '../src/chat/context';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays, CALENDAR, clampPayday, cycleOf, monthOf, todayVN } from '../src/lib/time';
import { autoGoal, computeStreak } from '../src/services/streak';

describe('cycleOf: kỳ ngân sách theo ngày lương', () => {
  it('payday 1 trùng tháng dương lịch', () => {
    expect(CALENDAR.of('2026-11-30')).toBe('2026-11');
    expect(CALENDAR.start('2026-11')).toBe('2026-11-01');
    expect(CALENDAR.end('2026-11')).toBe('2026-11-30');
    expect(CALENDAR.days('2026-02')).toBe(28);
    expect(CALENDAR.daysLeft('2026-11-30')).toBe(1);
  });

  it('payday 10: 05/12 thuộc kỳ 2026-11 (10/11 → 09/12)', () => {
    const c = cycleOf(10);
    expect(c.of('2026-12-05')).toBe('2026-11');
    expect(c.of('2026-12-10')).toBe('2026-12');
    expect(c.start('2026-11')).toBe('2026-11-10');
    expect(c.end('2026-11')).toBe('2026-12-09');
    expect(c.days('2026-11')).toBe(30);
    expect(c.dayIndex('2026-11-14')).toBe(5);
    expect(c.daysLeft('2026-12-09')).toBe(1);
  });

  it('qua năm và tháng 2', () => {
    const c = cycleOf(25);
    expect(c.of('2027-01-03')).toBe('2026-12');
    expect(c.end('2026-12')).toBe('2027-01-24');
    expect(c.days('2027-01')).toBe(31);
    expect(c.days('2027-02')).toBe(28);
  });

  // Linh duyệt 01/12 (QC vòng 5, R5-990): cho chọn 29 đến 31, 31 = "Cuối tháng"
  it('clampPayday giới hạn 1..31', () => {
    expect(clampPayday(0)).toBe(1);
    expect(clampPayday(31)).toBe(31);
    expect(clampPayday(45)).toBe(31);
    expect(clampPayday(null)).toBe(1);
    expect(clampPayday(15.7)).toBe(15);
  });
});

describe('streak theo kỳ lương', () => {
  const budgets = [{ key: 'food' as const, label: 'Ăn uống', icon: 'utensils', limit: 3_000_000, priority: 2 as const }];
  it('mục tiêu ngày chia cho số ngày của kỳ', () => {
    expect(autoGoal(budgets, '2026-02', CALENDAR)).toBe(107_000); // 3tr / 28
    expect(autoGoal(budgets, '2026-01', cycleOf(10))).toBe(97_000); // 10/01 → 09/02 = 31 ngày
  });

  it('dùng ngân sách của kỳ chứa ngày, không phải tháng dương lịch', () => {
    const c = cycleOf(10);
    const today = '2026-12-05'; // thuộc kỳ 2026-11
    const r = computeStreak({
      today,
      cycle: c,
      override: null,
      budgets: { '2026-11': budgets },
      txns: [{ id: 'a', userId: 'u', amount: 50_000, category: 'food', merchant: null, date: today, description: null, isIncome: false }],
    });
    expect(r.today.goal).toBe(100_000); // 3tr / 30 ngày
    expect(r.today.status).toBe('met');
  });
});

describe('API theo ngày lương', () => {
  const H = { 'x-demo-user': 'demo1' };

  it('PATCH /me payday → /me, /dashboard, ngữ cảnh chat dùng kỳ mới', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg: loadConfig(), repo });
    expect((await request(app).get('/api/me').set(H).expect(200)).body.payday).toBe(1);
    await request(app).patch('/api/me').set(H).send({ payday: 40 }).expect(400);
    const me = await request(app).patch('/api/me').set(H).send({ payday: 15 }).expect(200);
    expect(me.body.payday).toBe(15);
    const c = cycleOf(15);
    const today = todayVN();
    const dash = await request(app).get('/api/dashboard').set(H).expect(200);
    expect(dash.body.month).toBe(c.of(today));
    expect(dash.body.period).toMatchObject({ payday: 15, start: c.start(c.of(today)), end: c.end(c.of(today)), daysLeft: c.daysLeft(today) });
    const ctx = await buildFinanceContext(repo, 'u_demo1');
    expect(ctx.month).toBe(c.of(today));
    expect(ctx.periodStart).toBe(c.start(c.of(today)));
  });

  it('payday 1 giữ nguyên hành vi cũ: dashboard theo tháng dương lịch', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const dash = await request(app).get('/api/dashboard').set(H).expect(200);
    expect(dash.body.month).toBe(monthOf(todayVN()));
    expect(dash.body.period.start).toBe(`${monthOf(todayVN())}-01`);
  });

  it('ghi khoản chi: ngày trước 3 ngày cuối kỳ trước bị từ chối với câu chữ "kỳ"', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg: loadConfig(), repo });
    await repo.setPayday('u_demo1', 28);
    const c = cycleOf(28);
    const before = addDays(c.start(c.of(todayVN())), -4);
    const r = await request(app).post('/api/transactions').set(H).send({ amount: 10_000, category: 'food', date: before }).expect(400);
    expect(r.body.error.message).toContain('tháng trước');
  });
});

describe('[R5-990] ngày lương cuối tháng', () => {
  it('31 = cuối tháng: kỳ bắt đầu ngày cuối của từng tháng, liền nhau không hở', () => {
    const c = cycleOf(31);
    expect(c.start('2026-11')).toBe('2026-11-30');
    expect(c.end('2026-11')).toBe('2026-12-30');
    expect(c.start('2027-02')).toBe('2027-02-28');
    expect(c.end('2027-01')).toBe('2027-02-27');
    expect(c.of('2026-11-29')).toBe('2026-10');
    expect(c.of('2026-11-30')).toBe('2026-11');
    expect(c.of('2026-12-31')).toBe('2026-12');
    expect(c.of('2027-02-28')).toBe('2027-02');
    expect(c.days('2026-11')).toBe(31);
    // mọi ngày trong năm thuộc đúng một kỳ
    for (let d = '2026-01-01'; d <= '2027-12-31'; d = addDays(d, 1)) {
      const k = c.of(d);
      expect(d >= c.start(k) && d <= c.end(k), d).toBe(true);
    }
  });
  it('30: tháng 2 bắt đầu ngày 28 (năm nhuận 29)', () => {
    const c = cycleOf(30);
    expect(c.start('2027-02')).toBe('2027-02-28');
    expect(c.start('2028-02')).toBe('2028-02-29');
    expect(c.start('2026-12')).toBe('2026-12-30');
  });
  it('API nhận 29, 30, 31; 32 bị 400', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const H = { 'x-demo-user': 'demo2' };
    for (const p of [29, 30, 31]) expect((await request(app).patch('/api/me').set(H).send({ payday: p })).status).toBe(200);
    await request(app).patch('/api/me').set(H).send({ payday: 32 }).expect(400);
    await request(app).get('/api/dashboard').set(H).expect(200);
  });
});

describe('GET /transactions?month=<tháng dương lịch của hôm nay> khi lương sau mùng 1 (prod 02/12: 400 invalid_month)', () => {
  it('hiểu là kỳ hiện tại; tháng sau đó vẫn 400', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg: loadConfig(), repo });
    const H = { 'x-demo-user': 'demo1' };
    await request(app).patch('/api/me').set(H).send({ payday: 28 }).expect(200);
    const today = todayVN();
    const cur = cycleOf(28).of(today);
    const cal = monthOf(today);
    const r = await request(app).get(`/api/transactions?month=${cal}`).set(H).expect(200);
    expect(r.body.month).toBe(cur);
    const next = `${Number(cal.slice(0, 4)) + (cal.endsWith('12') ? 1 : 0)}-${String((Number(cal.slice(5)) % 12) + 1).padStart(2, '0')}`;
    expect((await request(app).get(`/api/transactions?month=${next}`).set(H).expect(400)).body.error.code).toBe('invalid_month');
  });
});
