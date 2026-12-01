import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('nhóm mẫu cho tài khoản demo', () => {
  it('bản sao demo có sẵn nhóm 3 người, chuỗi 9 ngày, thú đã lớn, lời nhắc và yêu cầu chờ chính mình duyệt', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/auth/login').send({ email: 'demo1@test.com', password: 'demo123' }).expect(200);
    const { body } = await request(app).get('/api/groups/me').set(auth(login.body.token)).expect(200);
    const g = body.group;
    expect(g.members).toHaveLength(3);
    expect(g.streak).toBe(9);
    expect(g.pending).toBe(false);
    expect(g.pet.stage).toBe('young');
    expect(g.pet.accessories).toEqual(['scarf']);
    expect(g.nudges).toHaveLength(1);
    expect(g.exceptions).toHaveLength(1);
    expect(g.exceptions[0]).toMatchObject({ status: 'pending', approvals: 1, needed: 2, can_vote: true, my_vote: null });
    expect(body.coins).toBeGreaterThan(0);
    const vy = g.members.find((m: { name: string }) => m.name === 'Thảo Vy');
    expect(vy.spent_today).toBe(265_000);

    // Duyệt thì yêu cầu được chấp nhận ngay.
    const vote = await request(app).post(`/api/groups/exceptions/${g.exceptions[0].id}/vote`).set(auth(login.body.token)).send({ approve: true });
    expect(vote.status).toBe(200);
    const after = await request(app).get('/api/groups/me').set(auth(login.body.token)).expect(200);
    expect(after.body.group.exceptions[0].status).toBe('approved');
  });

  it('khôi phục demo không tạo nhóm thứ hai; hai bản sao có nhóm riêng', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const a = await request(app).post('/api/demo/clone').send({ account: 'demo2' }).expect(201);
    const b = await request(app).post('/api/demo/clone').send({ account: 'demo2' }).expect(201);
    const ga = (await request(app).get('/api/groups/me').set(auth(a.body.token))).body.group;
    const gb = (await request(app).get('/api/groups/me').set(auth(b.body.token))).body.group;
    expect(ga.id).not.toBe(gb.id);
    await request(app).post('/api/demo/reset').set(auth(a.body.token)).expect(200);
    const again = (await request(app).get('/api/groups/me').set(auth(a.body.token))).body.group;
    expect(again.id).toBe(ga.id);
  });
});

describe('seedGroup (ghi gộp nhóm mẫu)', () => {
  it('xu sau khi mua đồ khớp với lịch sử: kiếm theo ngày giữ, trừ giá món', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/auth/login').send({ email: 'demo2@test.com', password: 'demo123' }).expect(200);
    const g = (await request(app).get('/api/groups/me').set(auth(login.body.token))).body;
    // bạn: 6 xu × 11 ngày giữ chuỗi
    expect(g.coins).toBe(66);
    expect(g.group.pet.xp).toBe(180);
    expect(g.group.days.filter((d: { status: string }) => d.status === 'broken')).toHaveLength(1);
  });
});

describe('[DEMO-CLONE-RL] giới hạn tạo bản demo theo IP', () => {
  it('lần thứ 6 trong 10 phút bị 429 tiếng Việt; IP khác vẫn tạo được', async () => {
    const { app } = createApp({ cfg: loadConfig({ DEMO_CLONE_PER_10MIN: '5' }) });
    const clone = (ip: string) => request(app).post('/api/demo/clone').set('X-Forwarded-For', ip).send({ account: 'demo1' });
    for (let i = 0; i < 5; i++) await clone('10.1.1.1').expect(201);
    const r = await clone('10.1.1.1').expect(429);
    expect(r.body.error.code).toBe('demo_rate_limited');
    expect(r.body.error.message).toMatch(/10 phút/);
    await clone('10.1.1.2').expect(201);
    // đăng nhập bằng email demo cũng tạo bản sao nên tính chung
    await request(app).post('/api/auth/login').set('X-Forwarded-For', '10.1.1.1').send({ email: 'demo1@test.com', password: 'demo123' }).expect(429);
  });
});
