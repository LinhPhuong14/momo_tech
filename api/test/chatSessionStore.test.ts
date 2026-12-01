import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CHAT_MAX_TURNS } from '@app/shared';
import { createApp } from '../src/app';
import { SessionStore } from '../src/chat/session';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { CHAT_SESSION_TTL_MS } from '../src/data/types';

const H = { 'x-demo-user': 'demo1' };

/** Hai instance serverless dùng chung một database: mỗi createApp là một tiến trình riêng, chỉ chung repo. */
function twoInstances() {
  const repo = new MemoryRepo();
  const cfg = loadConfig();
  return { repo, a: createApp({ cfg, repo }).app, b: createApp({ cfg, repo }).app };
}

describe('phiên chat lưu qua repo, không chỉ trong RAM của instance', () => {
  it('tin thứ hai rơi vào instance khác vẫn thấy lượt trước: đếm lượt và "tại sao?" theo câu trước', async () => {
    const { a, b } = twoInstances();
    const first = await request(a).post('/api/chat').set(H).send({ message: 'Còn bao nhiêu tiền ăn uống?', session_id: 's-cross' });
    expect(first.status).toBe(200);
    expect(first.body.turn_count).toBe(1);
    expect(first.body.reply).toMatch(/ăn uống/i);

    const why = await request(b).post('/api/chat').set(H).send({ message: 'Tại sao?', session_id: 's-cross' });
    expect(why.status).toBe(200);
    expect(why.body.turn_count).toBe(2);
    // Có lịch sử thì giải thích đúng danh mục vừa nói; mất lịch sử thì chỉ hỏi lại "con số nào".
    expect(why.body.reply).toMatch(/ăn uống/i);
    expect(why.body.reply).not.toContain('con số nào');
  });

  it('giới hạn 20 tin của phiên giữ được khi đổi instance', async () => {
    const { repo, b } = twoInstances();
    await repo.saveChatSession({ userId: 'u_demo1', sessionId: 's-full', turns: CHAT_MAX_TURNS, history: [], updatedAt: new Date().toISOString() });
    const r = await request(b).post('/api/chat').set(H).send({ message: 'Ngân sách tháng này?', session_id: 's-full' });
    expect(r.body.intent).toBe('limit_reached');
    expect(r.body.turn_count).toBe(CHAT_MAX_TURNS);
  });

  it('phiên của người dùng khác hay phiên khác không bị đọc nhầm', async () => {
    const { a, b } = twoInstances();
    await request(a).post('/api/chat').set(H).send({ message: 'Còn bao nhiêu tiền ăn uống?', session_id: 's-own' });
    const other = await request(b).post('/api/chat').set({ 'x-demo-user': 'demo2' }).send({ message: 'Tại sao?', session_id: 's-own' });
    expect(other.body.turn_count).toBe(1);
    const fresh = await request(b).post('/api/chat').set(H).send({ message: 'Tại sao?', session_id: 's-new' });
    expect(fresh.body.turn_count).toBe(1);
  });

  it('phiên quá 6 giờ không dùng thì bắt đầu lại', async () => {
    const repo = new MemoryRepo();
    const old = new Date(Date.now() - CHAT_SESSION_TTL_MS - 1000).toISOString();
    await repo.saveChatSession({ userId: 'u_demo1', sessionId: 's-old', turns: 7, history: [{ role: 'user', content: 'x' }], updatedAt: old });
    expect(await repo.getChatSession('u_demo1', 's-old')).toBeNull();
    const s = await new SessionStore(repo).get('u_demo1', 's-old');
    expect(s.turns).toBe(0);
    expect(s.history).toEqual([]);
  });

  it('chỉ giữ 12 tin gần nhất và ghi xuống repo mỗi lượt', async () => {
    const repo = new MemoryRepo();
    const store = new SessionStore(repo);
    const s = await store.get('u_demo1', 's-trim');
    for (let i = 0; i < 8; i++) await store.record(s, `hỏi ${i}`, `đáp ${i}`);
    const saved = await repo.getChatSession('u_demo1', 's-trim');
    expect(saved?.turns).toBe(8);
    expect(saved?.history).toHaveLength(12);
    expect(saved?.history[0]).toEqual({ role: 'user', content: 'hỏi 2' });
    expect(saved?.history.at(-1)).toEqual({ role: 'assistant', content: 'đáp 7' });
  });

  it('xoá tài khoản hay khôi phục demo thì xoá luôn phiên chat', async () => {
    const repo = new MemoryRepo();
    const store = new SessionStore(repo);
    await store.record(await store.get('u_demo1', 's1'), 'hỏi', 'đáp');
    await repo.resetDemo('u_demo1');
    expect(await repo.getChatSession('u_demo1', 's1')).toBeNull();
  });
});
