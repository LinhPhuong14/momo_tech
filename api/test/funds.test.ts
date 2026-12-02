import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays, todayVN } from '../src/lib/time';
import { fundDebts, isFundAsk, matchFundIncoming } from '../src/services/funds';

// #14 (Linh 02/12): quỹ chung nhóm, chỉ phần mình góp tính vào ngân sách cá nhân
async function setup() {
  const repo = new MemoryRepo();
  const { app } = createApp({ cfg: loadConfig(), repo });
  const reg = await request(app).post('/api/auth/register').send({ name: 'Linh', email: `fund${Math.random()}@example.com`, password: 'matkhau1' }).expect(201);
  const H = { Authorization: `Bearer ${reg.body.token}` };
  const userId = (await request(app).get('/api/me').set(H)).body.id as string;
  const fund = (
    await request(app)
      .post('/api/funds')
      .set(H)
      .send({ title: 'Đà Lạt', my_pledge: 1_000_000, members: [{ name: 'Nam', pledge: 1_000_000 }, { name: 'Lan', pledge: 1_000_000 }], payee: { bankCode: 'VCB', account: '0123456789', name: 'Linh' } })
      .expect(201)
  ).body;
  return { app, repo, H, userId, fund };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const memberOf = (f: { members: any[] }, name: string) => f.members.find((m: { is_me: boolean; name: string }) => (name === 'me' ? m.is_me : m.name === name))!;

describe('quỹ chung', () => {
  it('tạo quỹ: bạn là thành viên, mỗi người có nội dung chuyển khoản và VietQR phần còn thiếu', async () => {
    const { fund } = await setup();
    expect(fund.code).toMatch(/^Q[A-Z2-9]{4}$/);
    expect(fund.members).toHaveLength(3);
    expect(memberOf(fund, 'me')).toMatchObject({ name: 'Linh', pledge: 1_000_000, memo: null, qr: null });
    expect(memberOf(fund, 'Nam')).toMatchObject({ owed: 1_000_000, memo: `${fund.code} NAM` });
    expect(memberOf(fund, 'Nam').qr).toContain('0123456789');
    expect(fund).toMatchObject({ pledged: 3_000_000, contributed: 0, spent: 0, balance: 0, payee: { accountMask: '•••• 6789' } });
  });

  it('phần mình góp thành khoản chi cá nhân; người khác góp và chi từ quỹ thì không', async () => {
    const { app, repo, H, userId, fund } = await setup();
    const today = todayVN();
    let f = (await request(app).post(`/api/funds/${fund.id}/contributions`).set(H).send({ member_id: memberOf(fund, 'me').id, amount: 1_000_000 }).expect(201)).body;
    f = (await request(app).post(`/api/funds/${fund.id}/contributions`).set(H).send({ member_id: memberOf(fund, 'Nam').id, amount: 1_000_000 }).expect(201)).body;
    f = (await request(app).post(`/api/funds/${fund.id}/expenses`).set(H).send({ amount: 1_200_000, description: 'Thuê homestay' }).expect(201)).body;
    expect(f).toMatchObject({ contributed: 2_000_000, spent: 1_200_000, balance: 800_000, my_contribution: 1_000_000, spent_per_member: 400_000 });
    expect(memberOf(f, 'Lan')).toMatchObject({ contributed: 0, owed: 1_000_000 });
    expect(memberOf(f, 'Nam')).toMatchObject({ owed: 0, qr: null });
    const txs = (await repo.listTransactions(userId, addDays(today, -1), today)).filter((t) => !t.isIncome);
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ amount: 1_000_000, category: 'entertainment', description: 'Góp quỹ Đà Lạt' });
    expect(f.entries[0]).toMatchObject({ kind: 'expense', description: 'Thuê homestay' });

    // Chi quá số dư bị chặn
    expect((await request(app).post(`/api/funds/${fund.id}/expenses`).set(H).send({ amount: 900_000, description: 'Ăn tối' }).expect(400)).body.error.code).toBe('over_balance');
    // Xoá lần góp làm quỹ âm thì chặn; xoá khoản chi trước rồi xoá lần góp của mình thì khoản chi cá nhân cũng mất
    const mine = f.entries.find((e: { kind: string; member_id: string }) => e.kind === 'contribution' && e.member_id === memberOf(f, 'me').id);
    expect((await request(app).delete(`/api/funds/${fund.id}/entries/${mine.id}`).set(H).expect(400)).body.error.code).toBe('over_balance');
    const exp = f.entries.find((e: { kind: string }) => e.kind === 'expense');
    await request(app).delete(`/api/funds/${fund.id}/entries/${exp.id}`).set(H).expect(200);
    f = (await request(app).delete(`/api/funds/${fund.id}/entries/${mine.id}`).set(H).expect(200)).body;
    expect(f.my_contribution).toBe(0);
    expect((await repo.listTransactions(userId, addDays(today, -1), today)).filter((t) => !t.isIncome)).toHaveLength(0);
  });

  it('ghi song song không mất lần nào', async () => {
    const { app, H, fund } = await setup();
    await Promise.all(
      [1, 2, 3, 4, 5].map((i) => request(app).post(`/api/funds/${fund.id}/contributions`).set(H).send({ member_id: memberOf(fund, 'Lan').id, amount: i * 10_000 }).expect(201)),
    );
    const f = (await request(app).get(`/api/funds/${fund.id}`).set(H).expect(200)).body;
    expect(f.contributed).toBe(150_000);
    expect(f.entries).toHaveLength(5);
  });

  it('kiểm đầu vào', async () => {
    const { app, H, fund } = await setup();
    expect((await request(app).post('/api/funds').set(H).send({ title: 'X', members: [{ name: 'Nam' }, { name: 'nam' }] }).expect(400)).body.error.code).toBe('duplicate_member');
    await request(app).post('/api/funds').set(H).send({ title: 'X', members: [] }).expect(400);
    await request(app).post(`/api/funds/${fund.id}/contributions`).set(H).send({ member_id: 'khong-co', amount: 10_000 }).expect(404);
    expect((await request(app).post(`/api/funds/${fund.id}/contributions`).set(H).send({ member_id: memberOf(fund, 'Nam').id, amount: 10_000, date: addDays(todayVN(), 1) }).expect(400)).body.error.code).toBe('invalid_date');
    await request(app).get('/api/funds/00000000-0000-4000-8000-000000000000').set(H).expect(404);
    await request(app).delete(`/api/funds/${fund.id}`).set(H).expect(204);
    expect((await request(app).get('/api/funds').set(H)).body.funds).toHaveLength(0);
  });
});

describe('tiền về khớp lần góp quỹ', () => {
  it('nội dung có mã quỹ và tên người còn thiếu; mã khoản chia (C…) không nhầm sang quỹ', async () => {
    const { repo, userId, fund } = await setup();
    const funds = await repo.funds.listFunds(userId);
    expect(matchFundIncoming(funds, { senderName: 'NGUYEN VAN NAM', amount: 1_000_000, memo: `${fund.code} NAM` })?.memberId).toBe(memberOf(fund, 'Nam').id);
    expect(matchFundIncoming(funds, { senderName: 'TRAN THI LAN', amount: 500_000, memo: `${fund.code} gop quy` })?.memberId).toBe(memberOf(fund, 'Lan').id);
    expect(matchFundIncoming(funds, { senderName: 'NAM', amount: 100_000, memo: 'CABCD NAM' })).toBeNull();
    expect(fundDebts(funds).map((d) => d.name).sort()).toEqual(['Lan', 'Nam']);
  });
});

describe('trợ lý: quỹ chung', () => {
  it('nhận câu hỏi về quỹ nhóm, không nhận quỹ đầu tư / tiết kiệm', () => {
    for (const q of ['quỹ Đà Lạt còn bao nhiêu', 'ai chưa góp quỹ', 'quỹ chung nhóm chi gì rồi']) expect(isFundAsk(q), q).toBe(true);
    for (const q of ['quỹ đầu tư nào tốt', 'chuyển 500k vào quỹ tiết kiệm', 'ai chưa trả tiền lẩu', 'tháng này còn bao nhiêu']) expect(isFundAsk(q), q).toBe(false);
  });

  it('trả lời số dư, ai còn thiếu, khoản chi gần nhất; không gọi LLM', async () => {
    const { app, H, fund } = await setup();
    await request(app).post(`/api/funds/${fund.id}/contributions`).set(H).send({ member_id: memberOf(fund, 'Nam').id, amount: 1_000_000 }).expect(201);
    await request(app).post(`/api/funds/${fund.id}/expenses`).set(H).send({ amount: 300_000, description: 'Vé xe' }).expect(201);
    const chat = (m: string) => request(app).post('/api/chat').set(H).send({ message: m, session_id: `f${Math.random()}` }).expect(200).then((r) => r.body);
    const a = await chat('quỹ Đà Lạt còn bao nhiêu');
    expect(a.reply).toContain('Quỹ "Đà Lạt" còn 700.000đ: đã góp 1.000.000đ, đã chi 300.000đ.');
    expect(a.reply).toContain('Khoản chi gần nhất: Vé xe 300.000đ.');
    const who = await chat('ai chưa góp quỹ');
    expect(who.reply).toContain('Còn thiếu: bạn 1.000.000đ, Lan 1.000.000đ.');
  });
});
