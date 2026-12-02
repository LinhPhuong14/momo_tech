import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays, todayVN } from '../src/lib/time';

// Trang Báo cáo từng ngày (Linh 02/12)
describe('GET /api/reports/daily', () => {
  const H = { 'x-demo-user': 'demo1' };

  it('các ngày đã qua, mới nhất trước, không có hôm nay; cùng số với Thử thách tuần', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const r = (await request(app).get('/api/reports/daily?days=10').set(H).expect(200)).body;
    const today = todayVN();
    expect(r.days).toHaveLength(10);
    expect(r.days[0].date).toBe(addDays(today, -1));
    expect(r.days.at(-1).date).toBe(addDays(today, -10));
    expect(r.days[0].line).toMatch(/^Hôm qua /);
    expect(r.days[1].line).toMatch(/^Ngày \d{2}\/\d{2} /);
    for (const d of r.days) {
      expect(['kept', 'over', 'no_spend', 'no_goal']).toContain(d.status);
      if (d.status === 'over') expect(d.spent).toBeGreaterThan(d.goal);
    }
    expect(r.kept_days).toBe(r.days.filter((d: { status: string }) => d.status === 'kept' || d.status === 'no_spend').length);
    // Báo cáo hôm qua của Thử thách tuần (không có khoản sắp tới) cùng mức và số đã chi
    const week = (await request(app).post('/api/week').set(H).send({}).expect(200)).body;
    if (week.report) expect([week.report.budget, week.report.spent]).toEqual([r.days[0].goal, r.days[0].spent]);
  });

  it('days ngoài 1–90 trả 400; mặc định 30', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    await request(app).get('/api/reports/daily?days=0').set(H).expect(400);
    await request(app).get('/api/reports/daily?days=91').set(H).expect(400);
    expect((await request(app).get('/api/reports/daily').set(H).expect(200)).body.days).toHaveLength(30);
  });
});

describe('trợ lý: "làm sao để tôi đạt được streak hôm nay"', () => {
  it('trả số của hôm nay và một việc làm ngay', async () => {
    const { isTodayStreakAsk } = await import('../src/chat/streakReply');
    expect(isTodayStreakAsk('Làm sao để tôi đạt được streak hôm nay?')).toBe(true);
    expect(isTodayStreakAsk('lam sao giu chuoi hom nay')).toBe(true);
    expect(isTodayStreakAsk('streak là gì')).toBe(false);
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const r = (await request(app).post('/api/chat').set({ Authorization: `Bearer ${login.body.token}` }).send({ message: 'Làm sao để tôi đạt được streak hôm nay?', session_id: 's' }).expect(200)).body;
    expect(r.reply).toMatch(/hôm nay mức chi là [\d.]+đ, bạn đã chi [\d.]+đ|Hôm nay bạn đã chi [\d.]+đ, quá mức/i);
  });
});

describe('GET /api/streak/today-tip: thẻ giữ chuỗi hôm nay', () => {
  it('cùng số với câu trả lời chat; có câu hỏi gửi sẵn cho trợ lý', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    const tip = (await request(app).get('/api/streak/today-tip').set(H).expect(200)).body;
    expect(['on_track', 'at_limit', 'over', 'no_goal']).toContain(tip.status);
    expect(tip.date).toBe(todayVN());
    expect(tip.tips.length).toBeGreaterThan(0);
    expect(tip.ask).toBe('Làm sao để giữ chuỗi ngày hôm nay?');
    if (tip.goal !== null) expect(tip.left).toBe(tip.goal - tip.spent);
    const r = (await request(app).post('/api/chat').set(H).send({ message: tip.ask, session_id: 't' }).expect(200)).body;
    if (tip.status === 'on_track') expect(r.reply).toContain(`còn ${tip.left.toLocaleString('vi-VN')}đ`);
    // Câu hỏi tiếp theo là nút (suggestions), không nằm cuối câu trả lời (Linh 02/12)
    expect(r.reply).not.toMatch(/Hỏi Ví/);
    expect(r.suggestions ?? []).toEqual(tip.suggestions);
    if (tip.status === 'on_track') expect(tip.suggestions[0]).toBe(`Ăn tối ${Math.floor(tip.left / 1000)}k ăn gì?`);
  });
});
