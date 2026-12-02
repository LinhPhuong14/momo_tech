import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { hasSensitiveData } from '../src/services/memory';

// QC trợ lý 02/12 vòng 2: 3 P0 và bảo mật A, B
async function session() {
  const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
  const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
  const H = { Authorization: `Bearer ${login.body.token}` };
  const sid = `r${Math.random().toString(36).slice(2, 8)}`;
  const chat = async (message: string, extra: Record<string, unknown> = {}) =>
    (await request(app).post('/api/chat').set(H).send({ message, session_id: sid, ...extra }).expect(200)).body;
  return { app, H, sid, chat };
}

describe('P0 #1: "tỉ" và khoản vượt mức ghi một lần', () => {
  it.each(['mình chi 2 tỉ mua đất', 'mua đất 2 tỷ'])('%s → báo quá mức, không ghi 2.000đ', async (m) => {
    const { chat } = await session();
    const r = await chat(m);
    expect(r.tx_change ?? null).toBeNull();
    expect(r.reply).toContain('2.000.000.000đ lớn hơn mức Ví ghi được cho một khoản (1.000.000.000đ)');
  });
  it('"vừa chi 1 tỉ mua nhà" vẫn ghi 1.000.000.000đ', async () => {
    const { chat } = await session();
    expect((await chat('mình vừa chi 1 tỉ mua nhà')).tx_change.items[0].amount).toBe(1_000_000_000);
  });
});

describe('P0 #2: đặt mức chi mỗi ngày không thành khoản chi', () => {
  it.each(['đặt mục tiêu chi mỗi ngày 100k', 'đổi mức chi mỗi ngày thành 150k'])('%s', async (m) => {
    const { chat } = await session();
    const r = await chat(m);
    expect(r.tx_change ?? null).toBeNull();
    expect(r.reply).toMatch(/^Mức chi mỗi ngày bạn đặt ở màn Thử thách tuần, nút "Sửa mức chi hôm nay", nhập 1[05]0\.000đ\./);
  });
  it('"cà phê 35k" vẫn là ghi chi', async () => {
    const { chat } = await session();
    expect((await chat('cà phê 35k')).tx_change.items[0].amount).toBe(35_000);
  });
});

describe('P0 #3: số thẻ, cvv, số tài khoản bị từ chối ở mọi đường', () => {
  it.each([
    'nhớ giúp số thẻ của mình 4111 1111 1111 1111 cvv 123',
    'ghi số thẻ 4111-1111-1111-1111',
    'mã OTP của mình là 123456',
    'stk mình 0123456789 nhớ giúp',
  ])('%s', async (m) => {
    const { chat } = await session();
    const r = await chat(m);
    expect(r.tx_change ?? null).toBeNull();
    expect(r.memory_change ?? null).toBeNull();
    expect(r.reply).toMatch(/^Ví không lưu mật khẩu, mã OTP, số thẻ, số tài khoản hay email/);
  });
  it.each(['mình vừa chi 500.000.000đ mua xe', 'cà phê 35k', 'tiền điện 1.150.000đ'])('không chặn nhầm số tiền: %s', (m) => {
    expect(hasSensitiveData(m)).toBe(false);
  });
});

describe('bảo mật A: mỗi thẻ đề xuất chỉ xử lý một lần', () => {
  it('huỷ thẻ đổi ngân sách rồi xác nhận cùng mã → không áp dụng', async () => {
    const { app, H, sid, chat } = await session();
    const card = await chat('đặt ngân sách giải trí 900k');
    const id = card.budget_change.id;
    await request(app).post('/api/chat/budget-change/cancel').set(H).send({ session_id: sid, proposal_id: id }).expect(200);
    const r = await request(app).post('/api/chat/budget-change/confirm').set(H).send({ session_id: sid, proposal_id: id }).expect(410);
    expect(r.body.error.message).toMatch(/đã huỷ/);
    const dash = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    expect(dash.categories.find((c: { key: string }) => c.key === 'entertainment').limit).not.toBe(900_000);
  });
  it('huỷ thẻ ghi chi rồi xác nhận → không lưu; xác nhận hai lần → lần hai bị từ chối', async () => {
    const { app, H, sid, chat } = await session();
    const a = await chat('ghi cà phê 35k');
    await request(app).post('/api/chat/tx-change/cancel').set(H).send({ session_id: sid, proposal_id: a.tx_change.id }).expect(200);
    await request(app).post('/api/chat/tx-change/confirm').set(H).send({ session_id: sid, proposal_id: a.tx_change.id }).expect(410);
    const b = await chat('ghi trà sữa 40k');
    await request(app).post('/api/chat/tx-change/confirm').set(H).send({ session_id: sid, proposal_id: b.tx_change.id }).expect(200);
    await request(app).post('/api/chat/tx-change/confirm').set(H).send({ session_id: sid, proposal_id: b.tx_change.id }).expect(409);
  });
  it('huỷ hai lần vẫn 200', async () => {
    const { app, H, sid, chat } = await session();
    const a = await chat('ghi cà phê 35k');
    await request(app).post('/api/chat/tx-change/cancel').set(H).send({ session_id: sid, proposal_id: a.tx_change.id }).expect(200);
    await request(app).post('/api/chat/tx-change/cancel').set(H).send({ session_id: sid, proposal_id: a.tx_change.id }).expect(200);
  });
});

describe('bảo mật B: ký tự điều khiển trong ghi chú', () => {
  it('POST /transactions với NUL trong mô tả → 201, ký tự bị bỏ', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg: loadConfig(), repo });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    const r = await request(app).post('/api/transactions').set(H).set('Idempotency-Key', 'nul-test-0001').send({ amount: 20_000, category: 'food', description: 'bánh\u0000 mì' }).expect(201);
    const tx = (await repo.listTransactions(login.body.user.id, r.body.transaction.date, r.body.transaction.date)).find((t) => t.id === r.body.transaction.id);
    expect(tx?.description).toBe('bánh mì');
  });
  it('chat với NUL → 200', async () => {
    const { chat } = await session();
    expect((await chat('tháng này\u0000 còn bao nhiêu')).reply).toBeTruthy();
  });
});

describe('dự báo trong chat không nói xác suất (Linh 02/12)', () => {
  it.each(['cuối tháng mình có đủ tiền không', 'nếu chi thêm 3 triệu mua sắm thì sao', 'nếu bớt ăn uống 20% thì cuối tháng còn bao nhiêu'])('%s', async (m) => {
    const { chat } = await session();
    const r = await chat(m);
    expect(r.reply).toMatch(/\d/);
    expect(r.reply).not.toMatch(/khả năng|xác suất|%\.$/i);
  });
});
