import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { routeMessage } from '../src/agent/router';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { extractMoneyAmounts } from '../src/lib/money';
import { confirmationOf } from '../src/services/budgetChange';
import { normalizeSpokenMoney } from '../src/services/spokenAmount';
import { amendAmountOf, isSpendStatement } from '../src/services/txChange';

// QC trợ lý Ví 02/12: 7 lỗi P0
async function session() {
  const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
  const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
  const H = { Authorization: `Bearer ${login.body.token}` };
  const sid = `q${Math.random().toString(36).slice(2, 8)}`;
  const chat = async (message: string, extra: Record<string, unknown> = {}) =>
    (await request(app).post('/api/chat').set(H).send({ message, session_id: sid, ...extra }).expect(200)).body;
  return { chat };
}

describe('P0 #1: chip "Gợi ý ăn gì hôm nay?"', () => {
  it('gợi ý theo mức một bữa, không chia đều phần còn lại cho số ngày', async () => {
    const { chat } = await session();
    const r = await chat('Gợi ý ăn gì hôm nay?');
    expect(r.reply).not.toMatch(/chưa đủ để gợi ý/);
    expect(r.reply).toMatch(/^Ăn uống còn 240\.000đ cho \d+ ngày\. Đây là món dưới [\d.]+đ cho một bữa:/);
    expect(r.recommendation_cards.length).toBeGreaterThanOrEqual(3);
  });
});

describe('P0 #2: "lưu" là đồng ý', () => {
  it.each(['lưu', 'ok lưu đi', 'lưu giúp mình', 'lưu lại nhé', 'ghi đi'])('%s → yes', (m) => {
    expect(confirmationOf(m)).toBe('yes');
  });
  it('"ghi cà phê 35k" rồi "lưu" → đã lưu', async () => {
    const { chat } = await session();
    const card = await chat('ghi cà phê 35k');
    const r = await chat('lưu', { pending_proposal_id: card.tx_change.id });
    expect(r.reply).toMatch(/^Đã lưu 35\.000đ "Cà phê" vào Ăn uống/);
    expect(r.tx_change_result.status).toBe('applied');
  });
});

describe('P0 #3: câu xoá/huỷ/sửa không vào đường ghi chi', () => {
  it.each(['xoá khoản cà phê 35k vừa ghi', 'huỷ khoản cà phê vừa ghi', 'sửa khoản cà phê 35k vừa ghi thành 40k'])('%s → tx_edit', (m) => {
    expect(routeMessage(m, [], {})).toBe('tx_edit');
  });
  it('xoá khoản vừa lưu → thẻ xoá đúng khoản', async () => {
    const { chat } = await session();
    const card = await chat('ghi cà phê 35k');
    await chat('lưu', { pending_proposal_id: card.tx_change.id });
    const r = await chat('xoá khoản cà phê 35k vừa ghi');
    expect(r.tx_change).toMatchObject({ kind: 'delete', items: [{ amount: 35_000, description: 'Cà phê' }] });
  });
});

describe('P0 #4: tỷ / tỉ', () => {
  it.each([
    ['1 tỷ', 1_000_000_000],
    ['1,5 tỉ', 1_500_000_000],
    ['2 tỷ 3', 2_300_000_000],
    ['một tỷ', 1_000_000_000],
  ])('%s → %i', (t, v) => {
    expect(extractMoneyAmounts(normalizeSpokenMoney(t))[0]).toBe(v);
  });
  it('"mua nhà" không bị coi là câu hỏi vì chữ "à" cuối', () => {
    expect(isSpendStatement('mình vừa chi 1 tỷ mua nhà')).toBe(true);
  });
  it('ghi 1 tỷ: đúng số, mô tả không dính chữ "tỷ", nhắc kiểm tra khoản lớn', async () => {
    const { chat } = await session();
    const r = await chat('mình vừa chi 1 tỷ mua nhà');
    expect(r.tx_change.items[0].amount).toBe(1_000_000_000);
    expect(r.tx_change.items[0].description).not.toMatch(/tỷ/i);
    expect(r.reply).toMatch(/khoản rất lớn, bạn kiểm tra lại số tiền/);
  });
});

describe('P0 #5: số nói tắt "bốn lăm", "ba lăm"', () => {
  it.each([
    ['ăn phở bốn lăm nghìn', 'ăn phở 45 nghìn'],
    ['cà phê ba lăm nghìn', 'cà phê 35 nghìn'],
    ['hai lăm k', '25 k'],
    ['hai trăm bốn lăm nghìn', '245 nghìn'],
    ['phở bò bốn lăm', 'phở bò 45'],
    ['mười lăm nghìn', '15 nghìn'],
    ['thứ năm ăn phở', 'thứ năm ăn phở'],
  ])('%s → %s', (t, want) => {
    expect(normalizeSpokenMoney(t)).toBe(want);
  });
});

describe('P0 #6: câu từ micro có món và số tiền → thẻ ghi chi', () => {
  it('"ờ thì cà phê ba lăm nghìn" → ghi 35.000đ, không đổi ngân sách', async () => {
    const { chat } = await session();
    const r = await chat('ờ thì cà phê ba lăm nghìn', { voice: true });
    expect(r.budget_change ?? null).toBeNull();
    expect(r.tx_change).toMatchObject({ kind: 'add', items: [{ amount: 35_000, category: 'food' }] });
  });
});

describe('P0 #7: sửa thẻ đang chờ', () => {
  it.each([
    ['sửa thành 40k', 40_000],
    ['nhầm, 45k mới đúng', 45_000],
    ['à nhầm 45k', 45_000],
    ['ghi 50k thôi', 50_000],
  ])('%s → %i', (m, v) => {
    expect(amendAmountOf(m)).toBe(v);
  });
  it('"ghi trà sữa 35k" rồi "sửa thành 40k" → thẻ ghi mới 40.000đ, giữ món', async () => {
    const { chat } = await session();
    const card = await chat('ghi trà sữa 35k');
    const r = await chat('sửa thành 40k', { pending_proposal_id: card.tx_change.id });
    expect(r.tx_change).toMatchObject({ kind: 'add', items: [{ amount: 40_000, description: 'Trà sữa', category: 'food' }] });
    expect(r.reply).toMatch(/^Sửa rồi nhé\. Mình ghi 40\.000đ "Trà sữa"/);
  });
});

describe('QC 02/12 P1: "cà phê 35k" ở ô nhập là ghi chi', () => {
  it.each([
    ['cà phê 35k', 'capture'],
    ['trà sữa 35k', 'capture'],
    ['ăn tối 150k', 'recommendation'],
    ['có 80k thì ăn bún hay phở', 'recommendation'],
  ])('%s → %s', (m, kind) => {
    expect(routeMessage(m, [], {})).toBe(kind);
  });
});

describe('GET /suggestions: meal_cap (cùng mức một bữa với trợ lý)', () => {
  it('Ăn uống có meal_cap, Mua sắm không có', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    const food = (await request(app).get('/api/suggestions?category=food&budget=240000').set(H).expect(200)).body;
    expect(food.meal_cap).toBeGreaterThanOrEqual(30_000);
    expect(food.meal_cap).toBeLessThanOrEqual(80_000);
    const chat = (await request(app).post('/api/chat').set(H).send({ message: 'Gợi ý ăn gì hôm nay?', session_id: 'm' }).expect(200)).body;
    expect(chat.reply).toContain(`món dưới ${food.meal_cap.toLocaleString('vi-VN')}đ`);
    const shop = (await request(app).get('/api/suggestions?category=shopping&budget=250000').set(H).expect(200)).body;
    expect(shop.meal_cap).toBeUndefined();
  });
});
