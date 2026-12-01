import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { addDays, setDemoDayOffset, todayVN } from '../src/lib/time';
import { coinsEarned, dayXp, judgeDay, petMood, petStage, tally, votesNeeded, type MemberDay } from '../src/services/group';
import { JoinGuard } from '../src/routes/group';

const md = (spent: number, exception: MemberDay['exception'] = null, active = true): MemberDay => ({ userId: 'u', cap: 200_000, spent, active, exception });

describe('quy tắc chuỗi chung', () => {
  it('judgeDay: giữ khi mọi người trong mức hoặc được miễn; vượt chưa xin thì còn mở tới hết hôm sau', () => {
    expect(judgeDay([md(200_000), md(0, null, false)], false)).toBe('kept');
    expect(judgeDay([md(100_000), md(250_000, 'approved')], false)).toBe('kept');
    expect(judgeDay([md(100_000), md(250_000)], false)).toBe('open');
    expect(judgeDay([md(100_000), md(250_000, 'pending')], false)).toBe('open');
    expect(judgeDay([md(100_000), md(250_000, 'rejected')], false)).toBe('broken');
    expect(judgeDay([md(100_000), md(250_000, 'pending')], true)).toBe('broken');
    expect(judgeDay([], true)).toBe('kept');
  });

  it('xu: 1 xu mỗi 10.000đ còn dư, tối đa 20; không giao dịch hoặc vượt thì 0', () => {
    expect(coinsEarned(md(55_000))).toBe(14);
    expect(coinsEarned({ ...md(0), cap: 1_000_000 })).toBe(20);
    expect(coinsEarned(md(0, null, false))).toBe(0);
    expect(coinsEarned(md(210_000, 'approved'))).toBe(0);
  });

  it('phiếu cần có: cặp 1, nhóm 3 cần cả 2, nhóm 4 cần 2/3, nhóm 5 cần 3/4', () => {
    expect([2, 3, 4, 5].map(votesNeeded)).toEqual([1, 2, 2, 3]);
    expect(tally(1, 0, 2)).toBe('approved');
    expect(tally(0, 1, 2)).toBe('rejected');
    expect(tally(1, 0, 3)).toBe('pending');
    expect(tally(1, 1, 3)).toBe('rejected');
    expect(tally(2, 1, 4)).toBe('approved');
    expect(tally(1, 2, 5)).toBe('rejected'); // còn 2 người, cần 3
  });

  it('thú: giai đoạn theo XP, không tụt; tâm trạng không bao giờ "chết"', () => {
    expect(petStage(0)).toMatchObject({ stage: 'egg', next: 30 });
    expect(petStage(30)).toMatchObject({ stage: 'baby', next: 100 });
    expect(petStage(10_000)).toMatchObject({ stage: 'rare', next: null });
    expect(petMood(0, true, false)).toBe('sleepy');
    expect(petMood(0, true, true)).toBe('happy');
    expect(petMood(1, false, false)).toBe('calm');
    expect(petMood(3, false, false)).toBe('happy');
    expect([1, 3, 7].map(dayXp)).toEqual([10, 30, 60]);
  });
});

describe('API chuỗi chung', () => {
  let app: ReturnType<typeof createApp>['app'];
  let ids = 0;
  const today = todayVN();
  beforeEach(() => {
    app = createApp({ cfg: loadConfig() }).app;
  });
  afterEach(() => setDemoDayOffset(0));

  async function user(name: string) {
    const r = await request(app).post('/api/auth/register').send({ name, email: `${name.toLowerCase()}${ids++}@example.com`, password: 'matkhau1' }).expect(201);
    return { id: r.body.user.id as string, H: { Authorization: `Bearer ${r.body.token}` } };
  }
  const me = (u: { H: Record<string, string> }) => request(app).get('/api/groups/me').set(u.H).expect(200);
  const spend = (u: { H: Record<string, string> }, amount: number, date = todayVN()) => request(app).post('/api/transactions').set(u.H).send({ amount, category: 'food', date }).expect(201);

  async function pair() {
    const a = await user('An');
    const b = await user('Binh');
    const c = await request(app).post('/api/groups').set(a.H).send({ name: 'Nhà mình', daily_cap: 200_000 }).expect(201);
    const code = c.body.group.invite_code as string;
    await request(app).post('/api/groups/join').set(b.H).send({ code: code.toLowerCase() }).expect(200);
    return { a, b, code };
  }

  it('tạo nhóm, mời bằng mã; mã sai 404; đã ở nhóm thì không tạo/vào nhóm khác', async () => {
    const { a, b, code } = await pair();
    const r = await me(b);
    expect(r.body.group).toMatchObject({ name: 'Nhà mình', daily_cap: 200_000, streak: 0, pending: false, invite_code: code });
    expect(r.body.group.members.map((m: { name: string; owner: boolean }) => [m.name, m.owner])).toEqual([
      ['An', true],
      ['Binh', false],
    ]);
    await request(app).post('/api/groups/join').set(a.H).send({ code: 'ZZZZZZ' }).expect(404);
    await request(app).post('/api/groups').set(b.H).send({ name: 'Khác', daily_cap: 100_000 }).expect(409);
    await request(app).post('/api/groups/join').set(b.H).send({ code }).expect(409);
  });

  it('tối đa 5 người; mã hết hạn sau 7 ngày (410)', async () => {
    const { code } = await pair();
    for (const n of ['C', 'D', 'E']) await request(app).post('/api/groups/join').set((await user(n)).H).send({ code }).expect(200);
    await request(app).post('/api/groups/join').set((await user('F')).H).send({ code }).expect(409);
    setDemoDayOffset(8);
    const late = await user('G');
    await request(app).post('/api/groups/join').set(late.H).send({ code }).expect(410);
  });

  it('riêng tư: chỉ thấy % của nhau; số tiền chỉ hiện khi người đó bật chia sẻ', async () => {
    const { a, b } = await pair();
    await spend(a, 100_000);
    const seen = (await me(b)).body.group.members.find((m: { id: string }) => m.id === a.id);
    expect(seen).toMatchObject({ pct_today: 50, spent_today: null });
    expect((await me(a)).body.group.members.find((m: { me: boolean }) => m.me)).toMatchObject({ spent_today: 100_000 });
    await request(app).patch('/api/groups/me').set(a.H).send({ share_amounts: true }).expect(200);
    expect((await me(b)).body.group.members.find((m: { id: string }) => m.id === a.id).spent_today).toBe(100_000);
  });

  it('người ngoài không thấy nhóm và không thao tác được', async () => {
    const { a } = await pair();
    const out = await user('Out');
    expect((await me(out)).body.group).toBeNull();
    await request(app).post('/api/groups/nudge').set(out.H).send({ to: a.id }).expect(404);
    await request(app).post('/api/coins/gift').set(out.H).send({ to: a.id, amount: 1 }).expect(404);
    await request(app).post('/api/groups/exceptions').set(out.H).send({ reason_code: 'urgent' }).expect(404);
  });

  it('ngày qua mà cả hai trong mức: giữ chuỗi, thú +10 XP, xu cho người có ghi chi tiêu', async () => {
    const { a, b } = await pair();
    await spend(a, 55_000);
    setDemoDayOffset(1);
    const r = await me(a);
    expect(r.body.group).toMatchObject({ streak: 1, pending: false, days: [{ date: today, status: 'kept' }] });
    expect(r.body.group.pet).toMatchObject({ xp: 10, stage: 'egg', mood: 'calm' });
    expect(r.body.coins).toBe(14);
    expect((await me(b)).body.coins).toBe(0); // không ghi chi tiêu thì không có xu
    expect((await me(b)).body.group.pet.xp).toBe(10); // đọc lần 2 không cộng lại
  });

  it('vượt mà chưa xin miễn: ngày còn mở tới hết hôm sau; xin miễn được duyệt thì vẫn giữ chuỗi', async () => {
    const { a, b } = await pair();
    await spend(a, 260_000);
    setDemoDayOffset(1);
    expect((await me(b)).body.group).toMatchObject({ streak: 0, pending: true, days: [] });
    await request(app).post('/api/groups/exceptions').set(a.H).send({ date: today, reason_code: 'treat', reason_text: 'Mời bạn sinh nhật' }).expect(201);
    const pending = (await me(b)).body.group.exceptions[0];
    expect(pending).toMatchObject({ member_name: 'An', status: 'pending', can_vote: true, needed: 1, expires_on: addDays(today, 1), reason_text: 'Mời bạn sinh nhật' });
    await request(app).post(`/api/groups/exceptions/${pending.id}/vote`).set(a.H).send({ approve: true }).expect(403);
    const r = await request(app).post(`/api/groups/exceptions/${pending.id}/vote`).set(b.H).send({ approve: true }).expect(200);
    expect(r.body.group).toMatchObject({ streak: 1, pending: false });
    expect(r.body.group.exceptions[0].status).toBe('approved');
    await request(app).post(`/api/groups/exceptions/${pending.id}/vote`).set(b.H).send({ approve: false }).expect(409);
  });

  it('xin miễn không ai duyệt tới hết hôm sau: hết hạn = không duyệt, đứt chuỗi, thú buồn ngủ', async () => {
    const { a, b } = await pair();
    await spend(a, 260_000);
    await request(app).post('/api/groups/exceptions').set(a.H).send({ reason_code: 'urgent' }).expect(201);
    setDemoDayOffset(2);
    const r = await me(b);
    expect(r.body.group.days).toEqual([
      { date: today, status: 'broken' },
      { date: addDays(today, 1), status: 'kept' },
    ]);
    expect(r.body.group.streak).toBe(1);
  });

  it('bị từ chối thì đứt ngay; xin miễn ngày đã chốt hoặc quá hôm qua thì không được', async () => {
    const { a, b } = await pair();
    await spend(a, 260_000);
    await request(app).post('/api/groups/exceptions').set(a.H).send({ reason_code: 'other' }).expect(201);
    const id = (await me(b)).body.group.exceptions[0].id;
    await request(app).post(`/api/groups/exceptions/${id}/vote`).set(b.H).send({ approve: false }).expect(200);
    setDemoDayOffset(1);
    const r = await me(a);
    expect(r.body.group.days).toEqual([{ date: today, status: 'broken' }]);
    expect(r.body.group.pet.mood).toBe('sleepy');
    await request(app).post('/api/groups/exceptions').set(a.H).send({ date: today, reason_code: 'other' }).expect(409);
    await request(app).post('/api/groups/exceptions').set(a.H).send({ date: addDays(today, -1), reason_code: 'other' }).expect(400);
  });

  it('tối đa 2 lần xin miễn mỗi tuần (429); một mình trong nhóm thì không xin được', async () => {
    // Bắt đầu từ Thứ Ba để ba ngày liền nhau cùng một tuần
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
    const tue = (2 - dow + 7) % 7;
    setDemoDayOffset(tue);
    const { a } = await pair();
    await request(app).post('/api/groups/exceptions').set(a.H).send({ reason_code: 'urgent' }).expect(201);
    await request(app).post('/api/groups/exceptions').set(a.H).send({ reason_code: 'urgent' }).expect(409); // đã xin cho hôm nay
    setDemoDayOffset(tue + 1);
    await request(app).post('/api/groups/exceptions').set(a.H).send({ reason_code: 'health' }).expect(201);
    expect((await me(a)).body.group.exceptions_left_this_week).toBe(0);
    setDemoDayOffset(tue + 2);
    await request(app).post('/api/groups/exceptions').set(a.H).send({ reason_code: 'health' }).expect(429);
    const solo = await user('Solo');
    await request(app).post('/api/groups').set(solo.H).send({ name: 'Một mình', daily_cap: 100_000 }).expect(201);
    await request(app).post('/api/groups/exceptions').set(solo.H).send({ reason_code: 'urgent' }).expect(409);
  });

  it('nhắc nhẹ: mỗi người mỗi ngày một lần; người nhận thấy cho tới khi đánh dấu đã xem', async () => {
    const { a, b } = await pair();
    const r = await request(app).post('/api/groups/nudge').set(a.H).send({ to: b.id }).expect(200);
    expect(r.body.group.nudged_today).toEqual([b.id]);
    await request(app).post('/api/groups/nudge').set(a.H).send({ to: b.id }).expect(429);
    // QC vòng 3: tự nhắc chính mình có câu riêng, không phải "không ở trong nhóm"
    const self = await request(app).post('/api/groups/nudge').set(a.H).send({ to: a.id }).expect(400);
    expect(self.body.error.code).toBe('self_nudge');
    // Chỉ trưởng nhóm tạo mã mời mới (mã mới làm mã cũ hết hiệu lực)
    expect((await request(app).post('/api/groups/invite').set(b.H).expect(403)).body.error.code).toBe('not_owner');
    await request(app).post('/api/groups/invite').set(a.H).expect(200);
    expect((await me(b)).body.group.nudges).toEqual([{ from_name: 'An', date: today, text: expect.stringContaining('An nhắc bạn') }]);
    const seen = await request(app).post('/api/groups/nudges/seen').set(b.H).expect(200);
    expect(seen.body.group.nudges).toEqual([]);
  });

  it('xu: tặng trong nhóm, không đủ xu 409, quá 50 xu/ngày cho một người 429; mua đồ cho thú', async () => {
    const { a, b } = await pair();
    await request(app).post('/api/coins/gift').set(a.H).send({ to: b.id, amount: 5 }).expect(409);
    await spend(a, 10_000);
    setDemoDayOffset(1);
    expect((await me(a)).body.coins).toBe(19);
    const g = await request(app).post('/api/coins/gift').set(a.H).send({ to: b.id, amount: 9 }).expect(200);
    expect(g.body.coins).toBe(10);
    expect((await me(b)).body.coins).toBe(9);
    await request(app).post('/api/coins/gift').set(a.H).send({ to: a.id, amount: 1 }).expect(400);
    await request(app).post('/api/coins/gift').set(a.H).send({ to: b.id, amount: 51 }).expect(400);

    const fed = await request(app).post('/api/groups/pet/buy').set(b.H).send({ item: 'seed' }).expect(200);
    expect(fed.body.coins).toBe(4);
    expect(fed.body.group.pet).toMatchObject({ fed_today: true, mood: 'happy', xp: 10 }); // đồ ăn không cộng XP
    await request(app).post('/api/groups/pet/buy').set(b.H).send({ item: 'crown' }).expect(409);
    await request(app).post('/api/groups/pet/buy').set(b.H).send({ item: 'nope' }).expect(404);
  });

  it('chỉ trưởng nhóm đổi hạn mức chung; hạn mức riêng không cao hơn chung; giảm chung thì kéo riêng xuống', async () => {
    const { a, b } = await pair();
    await request(app).patch('/api/groups/me').set(b.H).send({ daily_cap: 300_000 }).expect(403);
    await request(app).patch('/api/groups/me').set(b.H).send({ cap: 300_000 }).expect(400);
    await request(app).patch('/api/groups/me').set(b.H).send({ cap: 150_000 }).expect(200);
    const r = await request(app).patch('/api/groups/me').set(a.H).send({ daily_cap: 120_000 }).expect(200);
    expect(r.body.group.members.map((m: { cap: number }) => m.cap)).toEqual([120_000, 120_000]);
  });

  it('rời nhóm: trưởng nhóm rời thì chuyển quyền; người cuối rời thì xoá nhóm', async () => {
    const { a, b, code } = await pair();
    await request(app).delete('/api/groups/me').set(a.H).expect(200);
    expect((await me(b)).body.group.members).toEqual([expect.objectContaining({ id: b.id, owner: true })]);
    await request(app).delete('/api/groups/me').set(b.H).expect(200);
    await request(app).post('/api/groups/join').set(a.H).send({ code }).expect(404);
  });

  it('xoá tài khoản thì rời nhóm', async () => {
    const { a, b } = await pair();
    await request(app).delete('/api/me').set(a.H).send({ password: 'matkhau1' }).expect(204);
    expect((await me(b)).body.group.members.map((m: { id: string }) => m.id)).toEqual([b.id]);
  });
});

describe('[GRP-BRUTE] chặn đoán mã mời', () => {
  it('mã mời mới 10 ký tự từ bảng chữ không dễ nhầm', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const reg = await request(app).post('/api/auth/register').send({ name: 'Mai', email: `mai.code${Date.now()}@example.com`, password: 'matkhau1' }).expect(201);
    const r = await request(app).post('/api/groups').set({ Authorization: `Bearer ${reg.body.token}` }).send({ name: 'Nhà', daily_cap: 200_000 }).expect(201);
    expect(r.body.group.invite_code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{10}$/);
  });

  it('lần thử thứ 11 trong giờ bị 429; sai 5 lần liên tiếp thì khoá 15 phút', () => {
    let now = 0;
    const g = new JoinGuard(() => now);
    for (let i = 0; i < 10; i++) expect(g.attempt('u1', 'ip-a')).toBe(0);
    expect(g.attempt('u1', 'ip-a')).toBeGreaterThan(0);
    expect(g.attempt('u2', 'ip-a')).toBeGreaterThan(0); // cùng IP, người khác cũng bị chặn
    expect(g.attempt('u3', 'ip-b')).toBe(0);
    for (let i = 0; i < 5; i++) g.fail('u3');
    expect(g.attempt('u3', 'ip-b')).toBe(900);
    now += 15 * 60_000 + 1;
    expect(g.attempt('u3', 'ip-b')).toBe(0);
  });

  it('qua API: mã sai nhiều lần trả 429 too_many_attempts', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const reg = await request(app).post('/api/auth/register').send({ name: 'Mai', email: `mai.brute${Date.now()}@example.com`, password: 'matkhau1' }).expect(201);
    const H = { Authorization: `Bearer ${reg.body.token}` };
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await request(app).post('/api/groups/join').set(H).send({ code: `ZZZZZZZZ${String(i).padStart(2, '2')}`.slice(0, 10) })).status);
    expect(codes.slice(0, 5).every((s) => s === 404)).toBe(true);
    expect(codes[5]).toBe(429);
  });
});
