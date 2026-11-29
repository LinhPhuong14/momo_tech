import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { buildSeed } from '../src/data/seed';
import type { TransactionRow } from '../src/data/types';
import { addDays, todayVN } from '../src/lib/time';
import { STREAK_LADDERS } from '@app/shared';
import { computeStreak, MAX_BONUS, nextMilestone, planReason, profileOf, streakHistory, type StreakInput } from '../src/services/streak';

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

  it('demo1: hồ sơ hay vượt, streak dưới mốc đầu để Ví không ăn mừng trước cảnh A', () => {
    const bad = days.filter((d) => {
      const s = computeStreak(seedInput('demo1', d));
      return s.plan.profile !== 'recovering' || s.count >= s.plan.milestones[0]!;
    });
    expect(bad).toEqual([]);
  });

  it('demo2: hồ sơ đang tập (mốc 3 · 7 · 14 · 30), mục tiêu không bị nới', () => {
    const bad = days.filter((d) => {
      const s = computeStreak(seedInput('demo2', d));
      return s.plan.profile !== 'building' || s.plan.bonus !== 0;
    });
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
    expect(s0).toMatchObject({ streak_count: 6, auto_goal: s0.daily_goal, goal_overridden: false, today_status: 'no_data', next_milestone: 7, profile: 'building', milestones: [3, 7, 14, 30] });
    // Mốc 3 đã qua từ trước: trao lặng lẽ, không ăn mừng lại
    expect(s0.badges.map((b: { code: string }) => b.code)).toEqual(['streak_3']);
    expect(s0.just_earned).toEqual([]);

    await request(app).post('/api/transactions').set(D).send({ amount: 50_000, category: 'food' }).expect(201);
    const s1 = (await get()).body;
    expect(s1).toMatchObject({ streak_count: 7, today_status: 'on_track', just_earned: ['streak_7'], next_milestone: 14 });
    expect(s1.badges.map((b: { code: string }) => b.code)).toEqual(['streak_3', 'streak_7']);
    expect((await get()).body.just_earned).toEqual([]);

    // Hóa đơn không tính vào chi tiêu ngày
    await request(app).post('/api/transactions').set(D).send({ amount: 500_000, category: 'bills' }).expect(201);
    expect((await get()).body).toMatchObject({ streak_count: 7, today_spent: 50_000 });

    await request(app).post('/api/transactions').set(D).send({ amount: 200_000, category: 'shopping' }).expect(201);
    const s2 = (await get()).body;
    expect(s2).toMatchObject({ streak_count: 6, today_status: 'over', today_spent: 250_000, goal_met_today: false });
    expect(s2.badges.map((b: { code: string }) => b.code)).toEqual(['streak_3', 'streak_7']);
  });

  it('PATCH /api/streak/goal: đặt riêng rồi bỏ', async () => {
    await request(app).post('/api/transactions').set(D).send({ amount: 250_000, category: 'food' }).expect(201);
    const auto = (await get()).body.auto_goal;
    const set = await request(app).patch('/api/streak/goal').set(D).send({ daily_goal: 300_000 }).expect(200);
    expect(set.body).toMatchObject({ daily_goal: 300_000, auto_goal: auto, goal_overridden: true, today_status: 'on_track', streak_count: 7 });
    const reset = await request(app).patch('/api/streak/goal').set(D).send({ daily_goal: null }).expect(200);
    expect(reset.body).toMatchObject({ daily_goal: auto, goal_overridden: false, today_status: 'over' });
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
    const after = (await get()).body;
    expect(after).toMatchObject({ streak_count: 6, goal_overridden: false });
    expect(after.badges.map((b: { code: string }) => b.code)).toEqual(['streak_3']);
  });
});

describe('streak cá nhân hóa', () => {
  // 2026-11-30 là thứ hai → cửa sổ hồ sơ của tuần này: 31/10 → 29/11.
  const today = '2026-11-30';
  const weekStart = '2026-11-30';
  const budgets = {
    '2026-10': [{ key: 'food' as const, label: 'Ăn uống', icon: 'utensils', limit: 3_100_000, priority: 2 as const }],
    '2026-11': [{ key: 'food' as const, label: 'Ăn uống', icon: 'utensils', limit: 3_000_000, priority: 2 as const }],
  }; // mục tiêu gốc 100.000đ/ngày
  const tx = (date: string, amount: number): TransactionRow => ({ id: date + amount, userId: 'u', amount, category: 'food', merchant: null, date, description: null, isIncome: false });
  /** n ngày có chi ngay trước tuần này (cũ → mới), `over` ngày đầu vượt (180k), còn lại đạt (`ok`). */
  const history = (n: number, over: number, ok = 50_000, overLast = false) =>
    Array.from({ length: n }, (_, i) => tx(addDays(weekStart, -(n - i)), (overLast ? i >= n - over : i < over) ? 180_000 : ok));
  const run = (txns: TransactionRow[], t = today, override: StreakInput['override'] = null) => computeStreak({ today: t, budgets, override, txns });

  it('biên hồ sơ: 10% / 35%, thiếu dữ liệu → building', () => {
    expect(profileOf(0.1)).toBe('steady');
    expect(profileOf(0.1001)).toBe('building');
    expect(profileOf(0.35)).toBe('building');
    expect(profileOf(0.3501)).toBe('recovering');
    expect(profileOf(null)).toBe('building');
    expect(run(history(6, 6)).plan).toMatchObject({ profile: 'building', overRate: null });
    expect(run(history(20, 2)).plan).toMatchObject({ profile: 'steady', milestones: STREAK_LADDERS.steady });
    expect(run(history(20, 7)).plan).toMatchObject({ profile: 'building', milestones: STREAK_LADDERS.building });
    expect(run(history(20, 8)).plan).toMatchObject({ profile: 'recovering', milestones: STREAK_LADDERS.recovering });
  });

  it('ngày không chi không tính vào tỉ lệ vượt', () => {
    const sparse = [tx('2026-11-01', 180_000), ...Array.from({ length: 9 }, (_, i) => tx(addDays(weekStart, -(i * 3 + 1)), 50_000))];
    expect(run(sparse).plan).toMatchObject({ dataDays: 10, overRate: 0.1, profile: 'steady' });
  });

  it('mốc kế tiếp luôn lớn hơn streak; hết thang → null', () => {
    const ladder = STREAK_LADDERS.recovering;
    for (let n = 0; n < 40; n++) {
      const next = nextMilestone(n, ladder);
      if (n >= 30) expect(next).toBeNull();
      else expect(next).toBeGreaterThan(n);
    }
    expect(nextMilestone(0, ladder)).toBe(2);
    expect(nextMilestone(2, ladder)).toBe(4);
  });

  it('recovering: mục tiêu được nới tới trung vị, tối đa +20%, không dưới mức gốc', () => {
    // trung vị 180k ≫ 100k, ngày cuối vượt nên chưa có mốc nào → chạm trần +20%
    const s = run(history(20, 12, 50_000, true));
    expect(s.plan.bonus).toBeCloseTo(MAX_BONUS);
    expect(s.today.goal).toBe(120_000);
    // trung vị dưới mức gốc → không nới
    const low = run(history(20, 8, 40_000));
    expect(low.plan.profile).toBe('recovering');
    expect(low.plan.bonus).toBe(0);
    expect(low.today.goal).toBe(100_000);
  });

  it('recovering: siết 5% cho mỗi mốc đã chạm vào đầu tuần', () => {
    // 12 ngày vượt rồi 8 ngày đạt liên tiếp → streak 8 qua các mốc 2, 4, 7 → bonus 20% − 15% = 5%
    const s = run(history(20, 12));
    expect(s.plan.bonus).toBeCloseTo(0.05);
    expect(s.today.goal).toBe(105_000);
  });

  it('recovering: mức nới không vượt phần ngân sách còn lại chia đều cho số ngày còn lại', () => {
    // Đầu tháng 12 đã tiêu gần hết: (3.000.000 − 2.880.000) / 2 ngày còn lại = 60.000 < mức gốc → giữ mức gốc
    const dec = { ...budgets, '2026-12': [{ key: 'food' as const, label: 'Ăn uống', icon: 'utensils', limit: 3_100_000, priority: 2 as const }] };
    const hist = Array.from({ length: 20 }, (_, i) => tx(addDays('2026-12-28', -(20 - i)), 180_000));
    const s = computeStreak({ today: '2026-12-30', budgets: dec, override: null, txns: [...hist, tx('2026-12-28', 2_880_000 - 180_000 * 19)] });
    expect(s.plan.profile).toBe('recovering');
    expect(s.today.goal).toBe(100_000);
  });

  it('mục tiêu tự đặt không bị nới', () => {
    const s = run(history(20, 12), today, { amount: 90_000, from: '2026-11-01' });
    expect(s.today.goal).toBe(90_000);
  });

  it('hồ sơ cố định trong tuần: dữ liệu trong tuần không đổi thang', () => {
    const base = history(20, 2);
    const s0 = run(base, '2026-12-03');
    const s1 = run([...base, tx('2026-11-30', 400_000), tx('2026-12-01', 400_000), tx('2026-12-02', 400_000)], '2026-12-03');
    expect(s1.plan.profile).toBe(s0.plan.profile);
    expect(s1.plan.milestones).toEqual(s0.plan.milestones);
  });

  it('câu giải thích nêu thang mốc và phần nới, số do code tính', () => {
    const s = run(history(20, 12, 50_000, true));
    const r = planReason(s.plan, s.today.goal, 100_000, false);
    expect(r).toContain('2, 4, 7, 14, 30');
    expect(r).toContain('20.000đ');
  });
});

describe('API: thang mốc đổi thì huy hiệu cũ vẫn giữ', () => {
  it('chỉ thêm mốc mới, không xoá mốc đã có', async () => {
    const { app } = createApp({ cfg: loadConfig({ DEMO_MODE: 'true' }) });
    const D = { 'x-demo-user': 'demo1' };
    const s = (await request(app).get('/api/streak').set(D).expect(200)).body;
    expect(s).toMatchObject({ profile: 'recovering', milestones: [2, 4, 7, 14, 30], next_milestone: 2 });
    expect(typeof s.reason).toBe('string');
  });
});
