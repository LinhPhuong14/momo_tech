import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { buildSeed } from '../src/data/seed';
import type { TransactionRow } from '../src/data/types';
import { addDays, todayVN } from '../src/lib/time';
import { computeStreak, streakHistory, type StreakInput } from '../src/services/streak';

function seedInput(template: 'demo1' | 'demo2', today: string): StreakInput {
  const seed = buildSeed(template, 'u', today);
  const txns = seed.transactions.map((t, i): TransactionRow => ({ ...t, id: String(i), userId: 'u' }));
  return { today, txns, budgets: seed.budgets, override: null };
}

describe('storyboard seed đúng vào mọi ngày (kể cả qua tháng mới)', () => {
  const days: string[] = [];
  for (let d = '2026-10-01'; d <= '2027-01-31'; d = addDays(d, 1)) days.push(d);

  it('demo2: 6 ngày liên tiếp, hôm nay chưa chi', () => {
    const bad = days.filter((d) => {
      const s = computeStreak(seedInput('demo2', d));
      return s.count !== 6 || s.today.status !== 'no_data';
    });
    expect(bad).toEqual([]);
  });

  it('demo1: streak < 3 để Ví không ăn mừng trước cảnh A', () => {
    const bad = days.filter((d) => computeStreak(seedInput('demo1', d)).count >= 3);
    expect(bad).toEqual([]);
  });

  it('demo2: lịch sử khớp storyboard (6 đạt, ngày 7 vượt, ngày 8 chỉ có Hóa đơn → không tính)', () => {
    const h = streakHistory(seedInput('demo2', '2026-12-02'), 9).map((d) => d.status);
    expect(h).toEqual(['no_data', 'missed', 'met', 'met', 'met', 'met', 'met', 'met', 'no_data']);
  });
});

describe('quy tắc đếm', () => {
  const today = '2026-11-28';
  const budgets = { '2026-11': [{ key: 'food' as const, label: 'Ăn uống', icon: 'utensils', limit: 3_000_000, priority: 2 as const }] };
  const tx = (date: string, amount: number, category: TransactionRow['category'] = 'food'): TransactionRow => ({
    id: date + amount, userId: 'u', amount, category, merchant: null, date, description: null, isIncome: false,
  });

  it('mục tiêu = ngân sách không gồm chi cố định / số ngày; vượt thì dừng; ngày nghỉ không phạt', () => {
    const s = computeStreak({
      today,
      budgets,
      override: null,
      txns: [tx('2026-11-27', 90_000), tx('2026-11-25', 100_000), tx('2026-11-24', 150_000), tx('2026-11-23', 50_000), tx('2026-11-26', 900_000, 'bills')],
    });
    expect(s.today.goal).toBe(100_000);
    expect(s.past).toBe(2); // 27 đạt, 26 chỉ có Hóa đơn → bỏ qua, 25 đạt (đúng bằng mục tiêu), 24 vượt → dừng
  });

  it('hôm nay: chi trong mục tiêu thì cộng ngay, vượt thì không', () => {
    const base = { today, budgets, override: null };
    expect(computeStreak({ ...base, txns: [tx('2026-11-27', 50_000), tx(today, 80_000)] }).count).toBe(2);
    expect(computeStreak({ ...base, txns: [tx('2026-11-27', 50_000), tx(today, 120_000)] }).count).toBe(1);
  });

  it('mục tiêu tự đặt chỉ áp dụng từ ngày đặt', () => {
    const s = computeStreak({ today, budgets, override: { amount: 200_000, from: today }, txns: [tx('2026-11-27', 150_000), tx(today, 150_000)] });
    expect(s.today.goal).toBe(200_000);
    expect(s.count).toBe(1); // hôm qua 150k > mức tự tính 100k
  });

  it('tháng chưa có ngân sách → dừng đếm', () => {
    const s = computeStreak({ today: '2026-11-02', budgets, override: null, txns: [tx('2026-11-01', 10_000), tx('2026-10-31', 10_000)] });
    expect(s.past).toBe(1);
  });
});

describe('API /api/streak (US-05)', () => {
  let app: ReturnType<typeof createApp>['app'];
  const D = { 'x-demo-user': 'demo2' };
  const get = () => request(app).get('/api/streak').set(D).expect(200);
  beforeEach(() => {
    app = createApp({ cfg: loadConfig({ DEMO_MODE: 'true' }) }).app;
  });

  it('demo2: 6 ngày → chi 50k hôm nay → 7 ngày + huy hiệu một lần → vượt → về lại 6, huy hiệu còn giữ', async () => {
    const s0 = (await get()).body;
    expect(s0).toMatchObject({ streak_count: 6, daily_goal: 170_000, auto_goal: 170_000, goal_overridden: false, today_status: 'no_data', badges: [], next_milestone: 7 });

    await request(app).post('/api/transactions').set(D).send({ amount: 50_000, category: 'food' }).expect(201);
    const s1 = (await get()).body;
    expect(s1).toMatchObject({ streak_count: 7, today_status: 'on_track', just_earned: ['streak_7'], next_milestone: 14 });
    expect(s1.badges.map((b: { code: string }) => b.code)).toEqual(['streak_7']);
    expect((await get()).body.just_earned).toEqual([]);

    // Hóa đơn không tính vào chi tiêu ngày
    await request(app).post('/api/transactions').set(D).send({ amount: 500_000, category: 'bills' }).expect(201);
    expect((await get()).body).toMatchObject({ streak_count: 7, today_spent: 50_000 });

    await request(app).post('/api/transactions').set(D).send({ amount: 200_000, category: 'shopping' }).expect(201);
    const s2 = (await get()).body;
    expect(s2).toMatchObject({ streak_count: 6, today_status: 'over', today_spent: 250_000, goal_met_today: false });
    expect(s2.badges.map((b: { code: string }) => b.code)).toEqual(['streak_7']);
  });

  it('PATCH /api/streak/goal: đặt riêng rồi bỏ', async () => {
    await request(app).post('/api/transactions').set(D).send({ amount: 250_000, category: 'food' }).expect(201);
    const set = await request(app).patch('/api/streak/goal').set(D).send({ daily_goal: 300_000 }).expect(200);
    expect(set.body).toMatchObject({ daily_goal: 300_000, auto_goal: 170_000, goal_overridden: true, today_status: 'on_track', streak_count: 7 });
    const reset = await request(app).patch('/api/streak/goal').set(D).send({ daily_goal: null }).expect(200);
    expect(reset.body).toMatchObject({ daily_goal: 170_000, goal_overridden: false, today_status: 'over' });
    await request(app).patch('/api/streak/goal').set(D).send({ daily_goal: -5 }).expect(400);
  });

  it('GET /api/streak/history?days=30: 30 ngày, ngày cuối là hôm nay', async () => {
    const h = await request(app).get('/api/streak/history?days=30').set(D).expect(200);
    expect(h.body.days).toHaveLength(30);
    expect(h.body.days.at(-1).date).toBe(todayVN());
    expect(h.body.days.slice(-7, -1).every((d: { status: string }) => d.status === 'met')).toBe(true);
  });

  it('người mới chưa có ngân sách: không có mục tiêu, streak 0', async () => {
    const r = await request(app).post('/api/auth/register').send({ name: 'Mới', email: 'moi@example.com', password: 'abc123' });
    const s = await request(app).get('/api/streak').set({ authorization: `Bearer ${r.body.token}` }).expect(200);
    expect(s.body).toMatchObject({ streak_count: 0, daily_goal: null, today_status: 'no_goal' });
  });

  it('khôi phục demo xoá huy hiệu và mục tiêu tự đặt', async () => {
    await request(app).post('/api/transactions').set(D).send({ amount: 50_000, category: 'food' }).expect(201);
    await get();
    await request(app).patch('/api/streak/goal').set(D).send({ daily_goal: 300_000 }).expect(200);
    await request(app).post('/api/demo/reset').set(D).expect(200);
    expect((await get()).body).toMatchObject({ streak_count: 6, badges: [], goal_overridden: false });
  });
});
