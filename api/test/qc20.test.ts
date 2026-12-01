import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { ruleCategory } from '../src/services/categorize';
import { parseOrderText } from '../src/services/splitParse';
import { typicalExpense, unusualAmount } from '../src/services/txGuards';
import { todayVN } from '../src/lib/time';

// QC 01/12: 20 kịch bản người dùng (S9, S13, S15, S17, S19, S5)
async function fresh() {
  const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
  const email = `qc${Math.random().toString(36).slice(2, 8)}@example.com`;
  const r = await request(app).post('/api/auth/register').send({ name: 'Thu Hằng', email, password: 'matkhau1' }).expect(201);
  return { app, H: { authorization: `Bearer ${r.body.token}` } };
}

describe('S15: token của tài khoản đã xoá', () => {
  it('mọi endpoint trả 401 sau khi xoá, không 200 rỗng hay 500', async () => {
    const { app, H } = await fresh();
    await request(app).get('/api/dashboard').set(H).expect(200);
    await request(app).delete('/api/me').set(H).send({ password: 'matkhau1' }).expect(204);
    for (const path of ['/api/me', '/api/dashboard', '/api/transactions', '/api/budget']) await request(app).get(path).set(H).expect(401);
    await request(app).post('/api/chat').set(H).send({ message: 'còn bao nhiêu', session_id: 'x' }).expect(401);
    await request(app).post('/api/transactions').set(H).send({ amount: 10_000, category: 'food' }).expect(401);
  });
});

describe('S9: nhập lại cùng file CSV', () => {
  const today = todayVN();
  const file = `date,amount,category,merchant,description\n${today},45000,Ăn uống,,Cơm\n${today},45000,Ăn uống,,Cơm\n${today},30000,Di chuyển,,Xe\n`;
  const post = (app: unknown, H: Record<string, string>, q = '') => request(app as never).post(`/api/transactions/import${q}`).set(H).set('content-type', 'text/csv').send(file);

  it('lần hai trả 409 kèm số dòng trùng, không ghi gì; skip bỏ dòng trùng, keep nhập hết', async () => {
    const { app, H } = await fresh();
    expect((await post(app, H).expect(201)).body).toMatchObject({ added: 3, skipped: 0 });
    const again = await post(app, H).expect(409);
    expect(again.body.error).toMatchObject({ code: 'import_duplicates', fields: { duplicates: '3', total: '3' } });
    const count = async () => (await request(app).get('/api/transactions').set(H).expect(200)).body.items.length;
    expect(await count()).toBe(3);
    expect((await post(app, H, '?duplicates=skip').expect(201)).body).toMatchObject({ added: 0, skipped: 3 });
    expect(await count()).toBe(3);
    expect((await post(app, H, '?duplicates=keep').expect(201)).body).toMatchObject({ added: 3, skipped: 0 });
    expect(await count()).toBe(6);
  });

  it('dòng trùng đếm theo số lần: đã có 1 khoản cơm, file có 2 thì chỉ 1 dòng là trùng', async () => {
    const { app, H } = await fresh();
    await request(app).post('/api/transactions').set(H).send({ amount: 45_000, category: 'food', description: 'Cơm' }).expect(201);
    const r = await post(app, H).expect(409);
    expect(r.body.error.fields.duplicates).toBe('1');
    expect((await post(app, H, '?duplicates=skip').expect(201)).body).toMatchObject({ added: 2, skipped: 1 });
  });
});

describe('S17: khoản lớn bất thường', () => {
  it('chưa có lịch sử: hỏi lại từ 50 triệu; xác nhận thì ghi', async () => {
    const { app, H } = await fresh();
    await request(app).post('/api/transactions').set(H).send({ amount: 10_000_000, category: 'shopping' }).expect(201);
    const r = await request(app).post('/api/transactions').set(H).send({ amount: 50_000_000, category: 'shopping' }).expect(409);
    expect(r.body.error.code).toBe('unusual_amount');
    await request(app).post('/api/transactions').set(H).send({ amount: 50_000_000, category: 'shopping', confirm_large: true }).expect(201);
  });

  it('có lịch sử: gấp 5 lần mức thường chi thì hỏi; hoá đơn cố định không hỏi', () => {
    const t = (amount: number, category = 'food') => ({ id: 'x', userId: 'u', amount, category, merchant: null, date: '2026-12-01', description: null, isIncome: false }) as never;
    const hist = Array.from({ length: 20 }, (_, i) => t(100_000 + i * 10_000));
    expect(typicalExpense(hist)).toBe(280_000);
    expect(unusualAmount(10_000_000, 'food', hist)?.message).toContain('lớn hơn nhiều so với mức bạn thường chi (khoảng 280.000đ)');
    expect(unusualAmount(1_200_000, 'food', hist)).toBeNull();
    expect(unusualAmount(10_000_000, 'bills', hist)).toBeNull();
    expect(unusualAmount(900_000, 'food', [])).toBeNull();
  });
});

describe('S13: hai nơi sửa cùng một khoản', () => {
  it('PATCH với version cũ trả 409 edit_conflict; không gửi version thì ghi như cũ', async () => {
    const { app, H } = await fresh();
    const t = (await request(app).post('/api/transactions').set(H).send({ amount: 40_000, category: 'food' }).expect(201)).body.transaction;
    const v = (await request(app).get('/api/transactions').set(H).expect(200)).body.items[0].version as string;
    await request(app).patch(`/api/transactions/${t.id}`).set(H).send({ amount: 41_000, version: v }).expect(200);
    const r = await request(app).patch(`/api/transactions/${t.id}`).set(H).send({ amount: 42_000, version: v }).expect(409);
    expect(r.body.error.code).toBe('edit_conflict');
    const now = (await request(app).get('/api/transactions').set(H).expect(200)).body.items[0];
    expect(now.amount).toBe(41_000);
    expect(now.version).not.toBe(v);
    await request(app).patch(`/api/transactions/${t.id}`).set(H).send({ amount: 43_000 }).expect(200);
  });
});

describe('S19, S5: đọc tin nhắn chia tiền, xếp danh mục đi chợ', () => {
  it('"ship 15k giảm 20k" trên một dòng: phí 15k, giảm 20k', () => {
    const r = parseOrderText('Mai 45k\nNam 70k\nship 15k giảm 20k');
    expect(r).toMatchObject({ sharedFee: 15_000, sharedDiscount: 20_000 });
    expect(r.members.reduce((s, m) => s + m.amount, 0)).toBe(110_000);
    expect(parseOrderText('Mai 45k\ngiảm 20k ship 10k')).toMatchObject({ sharedFee: 10_000, sharedDiscount: 20_000 });
  });

  it.each([
    ['gạo', 'food'],
    ['cá', 'food'],
    ['tôm', 'food'],
    ['siêu thị', 'food'],
    ['cà phê', 'food'],
    ['ca nhạc', 'entertainment'],
    ['sửa xe', 'transport'],
  ])('%s → %s', (text, cat) => {
    expect(ruleCategory(text)).toBe(cat);
  });
});

describe('S3: "Tôi vừa nhận lương" bắt đầu kỳ mới từ hôm nay', () => {
  it('đặt ngày lương là hôm nay, kỳ mới bắt đầu hôm nay, giữ các mức ngân sách; bấm lại không đổi gì', async () => {
    const { app, H } = await fresh();
    const today = todayVN();
    const day = Number(today.slice(8, 10));
    const other = day === 15 ? 16 : 15;
    await request(app).patch('/api/me').set(H).send({ payday: other }).expect(200);
    const oldMonth = (await request(app).get('/api/budget').set(H).expect(200)).body.month as string;
    await request(app).post('/api/budget').set(H).send({ month: oldMonth, items: [{ key: 'food', limit: 2_000_000, priority: 2 }] }).expect(200);

    const r = (await request(app).post('/api/me/paid-today').set(H).expect(200)).body;
    expect(r).toMatchObject({ changed: true, period_start: today });
    const dash = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    expect(dash.period.start).toBe(today);
    expect(dash.categories.find((c: { key: string }) => c.key === 'food').limit).toBe(2_000_000);

    const again = (await request(app).post('/api/me/paid-today').set(H).expect(200)).body;
    expect(again).toMatchObject({ changed: false, period_start: today, budget_copied: false });
  });
});
