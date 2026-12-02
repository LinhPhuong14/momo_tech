import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatResponse, ChallengeResponse, WeeklyChallenge } from '@app/shared';
import { routeMessage } from '../src/agent/router';
import { createApp } from '../src/app';
import { challengeAsk, challengeReply } from '../src/chat/challengeReply';
import { handleChat } from '../src/chat/orchestrator';
import { SessionStore } from '../src/chat/session';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { challengeState } from '../src/services/challengeState';
import { scripted } from './support/scriptedLlm';

const H = { 'x-demo-user': 'demo1' };
const U = 'u_demo1';

describe('nhận ra câu về thử thách tuần', () => {
  it.each([
    ['Thử thách tuần này là gì?', 'view'],
    ['thu thach tuan nay sao roi', 'view'],
    ['Nhận thử thách tuần này giúp mình', 'accept'],
    ['mình tham gia thử thách nhé', 'accept'],
    ['đổi thử thách khác đi', 'swap'],
    ['Đổi sang thử thách khác', 'swap'],
    ['bỏ qua thử thách tuần này', 'skip'],
    ['không nhận thử thách đâu', 'skip'],
  ])('%s → %s', (text, ask) => {
    expect(challengeAsk(text)).toBe(ask);
    expect(routeMessage(text, [])).toBe('challenge');
  });

  it.each(['Tiết kiệm đúng là một thử thách', 'Còn bao nhiêu tiền ăn uống?', 'chi tiêu tuần này thế nào'])('không phải: %s', (text) => {
    expect(challengeAsk(text)).toBeNull();
  });
});

describe('câu trả lời theo trạng thái thật', () => {
  const base: WeeklyChallenge = {
    week_start: '2026-11-30',
    week_end: '2026-12-06',
    category: 'food',
    label: 'Ăn uống',
    icon: 'utensils',
    target: 400_000,
    spent: 120_000,
    daily: [60_000, 60_000, 0, 0, 0, 0, 0],
    days_left: 5,
    status: 'offered',
    can_swap: true,
    reason: 'Tuần trước bạn chi Ăn uống 520.000đ.',
  };
  const state = (c: WeeklyChallenge | null): ChallengeResponse => ({ challenge: c, last_result: null, won_total: 0, badges: [], just_earned: [] });

  it('đang đề xuất: nói mục tiêu, nhắc bấm trên thẻ, kèm thẻ', () => {
    const r = challengeReply(state(base), 'accept');
    expect(r.reply).toBe('Thử thách tuần này là giữ Ăn uống dưới 400.000đ từ nay tới hết Chủ Nhật. Bạn bấm "Nhận thử thách" bên dưới là bắt đầu nhé.');
    expect(r.challenge).toBe(base);
    expect(challengeReply(state({ ...base, can_swap: false }), 'swap').reply).toContain('không còn danh mục khác để đổi');
  });

  it('đang tham gia: tiến độ và mức mỗi ngày; xin đổi thì nói đã nhận rồi', () => {
    const r = challengeReply(state({ ...base, status: 'active' }), 'swap');
    expect(r.reply).toBe('Thử thách tuần này bạn đã nhận nên không đổi hay bỏ được nữa. Ăn uống đã chi 120.000đ / 400.000đ, còn 280.000đ cho 5 ngày (khoảng 56.000đ mỗi ngày).');
    expect(r.amounts).toEqual(expect.arrayContaining([400_000, 120_000, 280_000, 56_000]));
  });

  it('vượt giữa tuần, đã bỏ qua, chưa có thử thách', () => {
    expect(challengeReply(state({ ...base, status: 'lost', spent: 450_000 }), 'view').reply).toContain('vượt 50.000đ');
    expect(challengeReply(state({ ...base, status: 'skipped' }), 'view')).toMatchObject({ challenge: null });
    expect(challengeReply(state(null), 'view').reply).toContain('chưa có danh mục nào đặt hạn mức');
  });
});

describe('chat: thử thách tuần', () => {
  let repo: MemoryRepo;
  beforeEach(() => {
    repo = new MemoryRepo();
  });

  it('"nhận thử thách" chỉ hiện thẻ, chưa nhận; bấm trên thẻ (API) mới nhận', async () => {
    const deps = { repo, llm: scripted([]).llm, sessions: new SessionStore() };
    const r = await handleChat(deps, U, 's1', 'Nhận thử thách tuần này giúp mình');
    const now = await challengeState(repo, U);
    expect(now.challenge).not.toBeNull(); // demo1 có hạn mức nên luôn có đề xuất
    expect(r.challenge).toMatchObject({ status: 'offered', category: now.challenge!.category });
    expect(r.reply).toContain('Nhận thử thách');
    expect((await challengeState(repo, U)).challenge!.status).toBe('offered');
  });

  it('API /api/chat trả thẻ thử thách', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo });
    const r = (await request(app).post('/api/chat').set(H).send({ message: 'thử thách tuần này là gì', session_id: 's1' }).expect(200)).body as ChatResponse;
    const now = (await request(app).get('/api/challenge').set(H).expect(200)).body as ChallengeResponse;
    expect(r.challenge).toEqual(now.challenge);
    expect(r.reply).toContain(`Thử thách tuần này: giữ ${now.challenge!.label} dưới`);
    await request(app).post('/api/challenge/accept').set(H).expect(200);
    const after = (await request(app).post('/api/chat').set(H).send({ message: 'nhận thử thách', session_id: 's1' }).expect(200)).body as ChatResponse;
    expect(after.challenge!.status).toBe('active');
    expect(after.reply).toMatch(/^Bạn đã nhận thử thách tuần này rồi\. /);
  });
});
