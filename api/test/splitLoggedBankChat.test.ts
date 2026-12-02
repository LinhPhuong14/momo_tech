import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays, todayVN } from '../src/lib/time';
import { isBankInboxAsk } from '../src/services/bankFeed';

// #14 (Linh 02/12): chia một khoản chi đã ghi; trợ lý "phân loại mấy khoản ngân hàng" (P-A2)
async function setup() {
  const repo = new MemoryRepo();
  const { app } = createApp({ cfg: loadConfig(), repo });
  const reg = await request(app).post('/api/auth/register').send({ name: 'Linh', email: `sl${Math.random()}@example.com`, password: 'matkhau1' }).expect(201);
  const H = { Authorization: `Bearer ${reg.body.token}` };
  const userId = (await request(app).get('/api/me').set(H)).body.id as string;
  const addTx = (b: object) => request(app).post('/api/transactions').set(H).send(b).expect(201).then((r) => r.body.transaction);
  const chat = (m: string) => request(app).post('/api/chat').set(H).send({ message: m, session_id: `x${Math.random()}` }).expect(200).then((r) => r.body);
  return { app, repo, H, userId, addTx, chat };
}
const payee = { bankCode: 'VCB', account: '0123456789', name: 'Linh' };

describe('chia một khoản chi đã ghi', () => {
  it('tạo khoản chia từ khoản chi: khoản đó còn phần của bạn; xoá khoản chia thì trả về số cũ', async () => {
    const { app, repo, H, userId, addTx } = await setup();
    const tx = await addTx({ amount: 1_200_000, category: 'food', description: 'Lẩu' });
    const draft = (await request(app).get(`/api/transactions/${tx.id}/split-draft?people=4`).set(H).expect(200)).body;
    expect(draft).toMatchObject({ title: 'Lẩu', total: 1_200_000, own_share: 300_000, transaction_id: tx.id });
    expect(draft.members).toHaveLength(3);
    const split = (
      await request(app).post('/api/splits').set(H).send({ title: draft.title, total: draft.total, payee, members: draft.members, transactionId: tx.id }).expect(201)
    ).body;
    expect((await repo.getTransaction(userId, tx.id))!.amount).toBe(300_000);
    // Một khoản chi chỉ chia một lần
    expect((await request(app).post('/api/splits').set(H).send({ title: 'Lẩu lần 2', total: 1_200_000, payee, members: draft.members, transactionId: tx.id }).expect(409)).body.error.code).toBe('already_split');
    expect((await request(app).get(`/api/transactions/${tx.id}/split-draft`).set(H).expect(409)).body.error.code).toBe('already_split');
    await request(app).delete(`/api/splits/${split.id}`).set(H).expect(204);
    expect((await repo.getTransaction(userId, tx.id))!.amount).toBe(1_200_000);
  });

  it('phần người khác phải nhỏ hơn khoản đã ghi; khoản thu không chia được', async () => {
    const { app, H, addTx } = await setup();
    const tx = await addTx({ amount: 300_000, category: 'food', description: 'Cà phê' });
    const members = [{ name: 'Nam', amount: 150_000 }, { name: 'Lan', amount: 150_000 }];
    expect((await request(app).post('/api/splits').set(H).send({ title: 'Cà phê', total: 300_000, payee, members, transactionId: tx.id }).expect(400)).body.error.code).toBe('own_share_zero');
  });

  it('chat: "chia khoản lẩu vừa ghi 4 người" soạn bản nháp gắn khoản chi; chưa nói số người thì hỏi lại', async () => {
    const { addTx, chat } = await setup();
    await addTx({ amount: 90_000, category: 'food', description: 'Cà phê' });
    const lau = await addTx({ amount: 1_200_000, category: 'food', description: 'Lẩu Thái', date: addDays(todayVN(), -1) });
    const b = await chat('chia khoản lẩu tối qua 4 người');
    expect(b.split_draft).toMatchObject({ transaction_id: lau.id, total: 1_200_000, own_share: 300_000 });
    expect(b.reply).toContain('Khoản "Lẩu Thái" 1.200.000đ');
    expect(b.reply).toContain('mỗi người 300.000đ');
    const named = await chat('chia khoản lẩu với Nam, Hùng và Lan');
    expect(named.split_draft.members.map((m: { name: string }) => m.name)).toEqual(['Nam', 'Hùng', 'Lan']);
    const ask = await chat('chia khoản vừa ghi');
    expect(ask.split_draft).toBeUndefined();
    expect(ask.reply).toContain('cho mấy người');
    expect(ask.suggestions).toHaveLength(3);
    // Câu chia tiền có số tiền mà không nhắc khoản đã ghi: vẫn là bản nháp thường (không gắn khoản chi)
    const plain = await chat('chia tiền lẩu 4 người 1tr2');
    expect(plain.split_draft.transaction_id).toBeUndefined();
  });
});

describe('trợ lý: khoản ngân hàng chưa phân loại', () => {
  it('nhận câu hỏi', () => {
    for (const q of ['phân loại giúp mình mấy khoản ngân hàng', 'có khoản ngân hàng nào chưa phân loại không', 'số dư bị trừ mà chưa biết khoản gì', 'xếp mấy giao dịch ngân hàng vào mục giúp mình'])
      expect(isBankInboxAsk(q), q).toBe(true);
    for (const q of ['liên kết ngân hàng thế nào', 'cà phê 35k', 'tháng này còn bao nhiêu']) expect(isBankInboxAsk(q), q).toBe(false);
  });

  it('chưa liên kết thì mời liên kết; có khoản thì liệt kê kèm gợi ý và trả thẻ', async () => {
    const { app, repo, H, userId, chat } = await setup();
    expect((await chat('phân loại giúp mình mấy khoản ngân hàng')).reply).toContain('chưa liên kết ngân hàng');
    const link = await repo.addBankLink({ userId, bankCode: 'VCB', last4: '1234' });
    expect((await chat('phân loại giúp mình mấy khoản ngân hàng')).reply).toContain('Không còn khoản ngân hàng nào');
    const now = new Date().toISOString();
    const base = { userId, bankLinkId: link.id, bankCode: 'VCB', last4: '1234', windowFrom: now, windowTo: now, date: todayVN(), senderName: null, memo: null };
    await repo.bankFeed.addBankEvents([{ ...base, amount: 85_000, direction: 'out' }, { ...base, amount: 500_000, direction: 'in', senderName: 'NAM', memo: 'tra tien' }]);
    const b = await chat('phân loại giúp mình mấy khoản ngân hàng');
    expect(b.reply).toContain('Bạn có 1 khoản chưa phân loại, tổng 85.000đ.');
    expect(b.reply).toContain('•••• 1234');
    expect(b.bank_events).toHaveLength(1);
    expect(b.bank_events[0]).toMatchObject({ amount: 85_000, direction: 'out', status: 'pending' });
    void app;
    void H;
  });
});
