import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { BudgetRow, TransactionRow } from '../src/data/types';
import { addDays, todayVN, weekStartOf } from '../src/lib/time';
import { challengeReason, challengeTarget, MIN_TARGET, rankChallenges, weeklyLimit, type ChallengeInput } from '../src/services/challenge';

const budget = (key: BudgetRow['key'], limit: number | null, priority: BudgetRow['priority'] = 2): BudgetRow => ({ key, label: key, icon: 'tag', limit, priority });
let n = 0;
const tx = (category: TransactionRow['category'], amount: number, date: string, isIncome = false): TransactionRow => ({
  id: String(n++),
  userId: 'u',
  amount,
  category,
  merchant: null,
  date,
  description: null,
  isIncome,
});

// Thứ Hai 2026-11-30; 4 tuần trước bắt đầu 2026-11-02. Tháng 11 có 30 ngày, tháng 12 có 31.
const WS = '2026-11-30';
const NOV = [budget('food', 3_000_000), budget('shopping', 1_500_000, 1), budget('bills', 1_200_000, 3), budget('transport', null)];

function input(txns: TransactionRow[], over: Partial<ChallengeInput> = {}): ChallengeInput {
  return { weekStart: WS, today: WS, txns, budgets: { '2026-11': NOV, '2026-12': NOV }, profile: 'building', ...over };
}

/** Chi `perWeek` cho danh mục ở mỗi tuần trong `weeks` tuần trước WS (chia đều vào thứ Ba). */
function history(category: TransactionRow['category'], perWeek: number[], ws = WS): TransactionRow[] {
  return perWeek.map((amt, i) => tx(category, amt, addDays(ws, -7 * (i + 1) + 1)));
}

describe('weeklyLimit', () => {
  it('chia hạn mức tháng theo từng ngày, tuần vắt qua 2 tháng cộng đúng phần của mỗi tháng', () => {
    const b = { '2026-11': [budget('food', 3_000_000)], '2026-12': [budget('food', 3_100_000)] };
    expect(weeklyLimit(b, 'food', '2026-11-02')).toBe(700_000);
    // 30/11 thuộc tháng 11 (100.000/ngày), 6 ngày tháng 12 (100.000/ngày)
    expect(weeklyLimit(b, 'food', WS)).toBe(700_000);
    expect(weeklyLimit({ '2026-11': [budget('food', 3_000_000)] }, 'food', WS)).toBe(100_000);
  });
});

describe('challengeTarget', () => {
  it('lấy min(phần hạn mức tuần, trung vị × k) và làm tròn xuống 10.000đ', () => {
    expect(challengeTarget(700_000, 800_000, 'building')).toBe(700_000);
    expect(challengeTarget(700_000, 600_000, 'building')).toBe(540_000);
    expect(challengeTarget(700_000, 600_000, 'steady')).toBe(510_000);
    expect(challengeTarget(700_000, 600_000, 'recovering')).toBe(570_000);
  });
  it('không dưới sàn 70% trung vị dù phần hạn mức tuần rất thấp', () => {
    expect(challengeTarget(100_000, 1_000_000, 'building')).toBe(700_000);
  });
  it('chưa có lịch sử: dùng phần hạn mức tuần × k; tối thiểu 10.000đ', () => {
    expect(challengeTarget(700_000, 0, 'building')).toBe(630_000);
    expect(challengeTarget(5_000, 0, 'steady')).toBe(MIN_TARGET);
  });
});

describe('rankChallenges', () => {
  it('chọn danh mục vượt nhiều tuần nhất; bỏ Hoá đơn và danh mục không có hạn mức', () => {
    const txns = [...history('food', [800_000, 900_000, 600_000, 750_000]), ...history('shopping', [400_000, 400_000, 300_000, 0]), ...history('bills', [9_000_000, 9_000_000, 9_000_000, 9_000_000]), ...history('transport', [999_000, 999_000])];
    const r = rankChallenges(input(txns));
    expect(r.map((c) => c.category)).toEqual(['food', 'shopping']);
    // food: các tuần trước 700.000/tuần → vượt 3/4; tuần này 1 ngày tháng 11 + 6 ngày tháng 12 (3.000.000/31) = 680.000.
    // Trung vị 775.000 × 0,9 = 697.500 → min(680.000, 697.500) = 680.000.
    expect(r[0]).toMatchObject({ overWeeks: 3, weeklyLimit: 680_000, median: 775_000, target: 680_000 });
    expect(r[1]).toMatchObject({ overWeeks: 2 });
  });

  it('hoà số tuần vượt: tỉ lệ chi tuần gần nhất cao hơn đứng trước', () => {
    const txns = [...history('food', [710_000, 0, 0, 0]), ...history('shopping', [500_000, 0, 0, 0]), tx('food', 10_000, addDays(WS, -14))];
    const r = rankChallenges(input(txns));
    expect(r.map((c) => c.overWeeks)).toEqual([1, 1]);
    expect(r[0]!.category).toBe('shopping'); // 500/350 > 710/700
  });

  it('thiếu dữ liệu (< 2 tuần có chi): xếp theo tỉ lệ chi tháng này, overWeeks = null', () => {
    const today = '2026-11-20';
    const ws = weekStartOf(today);
    const txns = [tx('food', 300_000, '2026-11-17'), tx('shopping', 900_000, '2026-11-18')];
    const r = rankChallenges(input(txns, { weekStart: ws, today }));
    expect(r[0]).toMatchObject({ category: 'shopping', overWeeks: null });
  });

  it('chưa đặt hạn mức nào: rỗng', () => {
    expect(rankChallenges(input([], { budgets: {} }))).toEqual([]);
  });

  it('khoản thu không tính vào chi', () => {
    const txns = [...history('food', [100_000, 100_000]), tx('food', 5_000_000, addDays(WS, -6), true)];
    expect(rankChallenges(input(txns))[0]).toMatchObject({ category: 'food', median: 100_000 });
  });
});

describe('challengeReason', () => {
  it('chỉ nói "tiết kiệm hơn" khi trần thấp hơn trung vị', () => {
    expect(challengeReason({ category: 'food', target: 540_000, weeklyLimit: 700_000, overWeeks: 2, median: 600_000 }, 'Ăn uống')).toContain('tiết kiệm hơn');
    expect(challengeReason({ category: 'food', target: 10_000, weeklyLimit: 7_000, overWeeks: 0, median: 5_000 }, 'Ăn uống')).not.toContain('tiết kiệm hơn');
  });
});

describe('API /api/challenge', () => {
  let built: ReturnType<typeof createApp>;
  const H = { 'x-demo-user': 'demo1' };
  const today = todayVN();
  const ws = weekStartOf(today);
  beforeEach(() => {
    built = createApp({ cfg: loadConfig() });
  });
  const get = () => request(built.app).get('/api/challenge').set(H).expect(200);
  const post = (a: string, code = 200) => request(built.app).post(`/api/challenge/${a}`).set(H).expect(code);

  it('GET tạo đề xuất tuần này một lần, có nhãn, icon, 7 ngày chi và lý do', async () => {
    const r = await get();
    expect(r.body.challenge).toMatchObject({ week_start: ws, week_end: addDays(ws, 6), status: 'offered', can_swap: true, label: expect.any(String), icon: expect.any(String) });
    expect(r.body.challenge.daily).toHaveLength(7);
    expect(r.body.challenge.target).toBeGreaterThanOrEqual(MIN_TARGET);
    expect(r.body.challenge.target % 10_000).toBe(0);
    expect(r.body.challenge.reason).toMatch(/đ/);
    const again = await get();
    expect(again.body.challenge).toMatchObject({ category: r.body.challenge.category, target: r.body.challenge.target });
  });

  it('nhận → active; nhận lại hoặc bỏ qua sau đó → 409', async () => {
    await get();
    const r = await post('accept');
    expect(r.body.challenge.status).toBe('active');
    expect(r.body.challenge.can_swap).toBe(false);
    await post('accept', 409);
    await post('skip', 409);
    await post('swap', 409);
  });

  it('đổi danh mục được 1 lần, sang danh mục khác; lần 2 → 409', async () => {
    const first = (await get()).body.challenge;
    const r = await post('swap');
    expect(r.body.challenge.category).not.toBe(first.category);
    expect(r.body.challenge).toMatchObject({ status: 'offered', can_swap: false });
    await post('swap', 409);
    expect((await post('skip')).body.challenge.status).toBe('skipped');
  });

  it('chốt tuần đã qua: đã nhận và trong mức → thắng + huy hiệu challenge_1; chưa nhận → skipped', async () => {
    const repo = built.deps.repo;
    const prev = addDays(ws, -7);
    const prev2 = addDays(ws, -14);
    await repo.saveChallenge({ userId: 'u_demo1', weekStart: prev, category: 'entertainment', target: 1_000_000_000, status: 'active', swapped: false });
    await repo.saveChallenge({ userId: 'u_demo1', weekStart: prev2, category: 'food', target: 10_000, status: 'offered', swapped: false });
    const r = await get();
    expect(r.body.last_result).toMatchObject({ week_start: prev, status: 'won', days_left: 0 });
    expect(r.body.won_total).toBe(1);
    expect(r.body.just_earned).toEqual(['challenge_1']);
    expect(r.body.badges).toEqual([{ code: 'challenge_1', weeks: 1, earned_at: expect.any(String) }]);
    expect((await repo.getChallenge('u_demo1', prev2))!.status).toBe('skipped');
    // Lần đọc sau không ăn mừng lại; huy hiệu streak không lẫn huy hiệu thử thách.
    expect((await get()).body.just_earned).toEqual([]);
    const s = await request(built.app).get('/api/streak').set(H).expect(200);
    expect(s.body.badges.every((b: { code: string }) => b.code.startsWith('streak_'))).toBe(true);
  });

  it('tuần đã qua vượt mức → thua, không có huy hiệu', async () => {
    const prev = addDays(ws, -7);
    await built.deps.repo.addTransaction({ userId: 'u_demo1', amount: 50_000, category: 'other', merchant: null, date: addDays(prev, 2), description: null, isIncome: false });
    await built.deps.repo.saveChallenge({ userId: 'u_demo1', weekStart: prev, category: 'other', target: 10_000, status: 'active', swapped: false });
    const r = await get();
    expect(r.body.last_result).toMatchObject({ status: 'lost' });
    expect(r.body.badges).toEqual([]);
  });

  it('đang trong tuần mà chi vượt trần → báo thua ngay (R3-134), chưa lưu chính thức', async () => {
    await built.deps.repo.saveChallenge({ userId: 'u_demo1', weekStart: ws, category: 'other', target: 10_000, status: 'active', swapped: false });
    await built.deps.repo.addTransaction({ userId: 'u_demo1', amount: 50_000, category: 'other', merchant: null, date: today, description: null, isIncome: false });
    const r = await get();
    expect(r.body.challenge).toMatchObject({ status: 'lost', target: 10_000 });
    expect(r.body.challenge.spent).toBeGreaterThan(10_000);
    expect((await built.deps.repo.getChallenge('u_demo1', ws))!.status).toBe('active');
  });

  it('đang trong tuần, chưa vượt trần → vẫn active', async () => {
    await built.deps.repo.saveChallenge({ userId: 'u_demo1', weekStart: ws, category: 'other', target: 1_000_000_000, status: 'active', swapped: false });
    const r = await get();
    expect(r.body.challenge.status).toBe('active');
  });

  it('tuần này chưa kết thúc thì không chốt, kể cả đang trong mức', async () => {
    await get();
    await post('accept');
    const r = await get();
    expect(r.body.challenge.status).toBe('active');
    expect(r.body.won_total).toBe(0);
  });

  it('tài khoản không có hạn mức nào: challenge = null; accept → 404', async () => {
    const reg = await request(built.app).post('/api/auth/register').send({ name: 'An', email: 'an@example.com', password: 'matkhau1' }).expect(201);
    const A = { Authorization: `Bearer ${reg.body.token}` };
    const r = await request(built.app).get('/api/challenge').set(A).expect(200);
    expect(r.body.challenge).toBeNull();
    await request(built.app).post('/api/challenge/accept').set(A).expect(404);
  });

  it('cần đăng nhập', async () => {
    await request(built.app).get('/api/challenge').expect(401);
  });
});
