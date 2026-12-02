import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays, todayVN } from '../src/lib/time';

// QC 02/12 vòng 6, P0 phía chat: góp quỹ không thành chi cá nhân, khoản nhỏ không trả góp
async function setup(funds: { title: string; members: string[] }[] = [{ title: 'Đà Lạt', members: ['Tùng', 'Lan'] }]) {
  const repo = new MemoryRepo();
  const { app } = createApp({ cfg: loadConfig(), repo });
  const reg = await request(app).post('/api/auth/register').send({ name: 'Linh', email: `r6${Math.random()}@example.com`, password: 'matkhau1' }).expect(201);
  const H = { Authorization: `Bearer ${reg.body.token}` };
  const userId = (await request(app).get('/api/me').set(H)).body.id as string;
  for (const f of funds) {
    await request(app)
      .post('/api/funds')
      .set(H)
      .send({ title: f.title, my_pledge: 1_000_000, members: f.members.map((name) => ({ name, pledge: 1_000_000 })) })
      .expect(201);
  }
  const chat = (m: string) => request(app).post('/api/chat').set(H).send({ message: m, session_id: `r6${Math.random()}` }).expect(200).then((r) => r.body);
  const fund = async (title: string) => ((await request(app).get('/api/funds').set(H).expect(200)).body.funds as { title: string; contributed: number; members: { name: string; is_me: boolean; contributed?: number; owed: number }[] }[]).find((f) => f.title === title)!;
  const txs = () => repo.listTransactions(userId, addDays(todayVN(), -3), todayVN());
  return { app, H, chat, fund, txs };
}

describe('N08 / N27: góp quỹ trong chat', () => {
  it('"Tùng vừa góp quỹ 500k": ghi lần góp của Tùng, không tạo khoản chi cá nhân', async () => {
    const { chat, fund, txs } = await setup();
    const r = await chat('Tùng vừa góp quỹ 500k');
    expect(r.tx_change ?? null).toBeNull();
    expect(r.reply).toContain('Đã ghi Tùng góp 500.000đ vào quỹ "Đà Lạt"');
    expect(r.reply).toContain('không tính vào ngân sách của bạn');
    const f = await fund('Đà Lạt');
    expect(f.contributed).toBe(500_000);
    expect(f.members.find((m) => m.name === 'Tùng')!.owed).toBe(500_000);
    expect(await txs()).toHaveLength(0);
  });

  it('"ghi giúp mình góp quỹ Đà Lạt 1 triệu": phần của mình là khoản chi của mình, một lần', async () => {
    const { chat, fund, txs } = await setup([{ title: 'Đà Lạt', members: ['Tùng'] }, { title: 'Hội An', members: ['Lan'] }]);
    const r = await chat('ghi giúp mình góp quỹ Đà Lạt 1 triệu');
    expect(r.reply).toContain('Đã ghi bạn góp 1.000.000đ vào quỹ "Đà Lạt"');
    expect(r.installment_draft ?? null).toBeNull();
    expect((await fund('Đà Lạt')).contributed).toBe(1_000_000);
    expect((await fund('Hội An')).contributed).toBe(0);
    const t = await txs();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ amount: 1_000_000, description: 'Góp quỹ Đà Lạt' });
  });

  it('nhiều quỹ mà không nêu tên: hỏi quỹ nào, không ghi gì', async () => {
    const { chat, fund } = await setup([{ title: 'Đà Lạt', members: ['Tùng'] }, { title: 'Hội An', members: ['Tùng'] }]);
    const r = await chat('Tùng vừa góp quỹ 500k');
    expect(r.reply).toMatch(/^Bạn ghi lần góp 500\.000đ vào quỹ nào\?/);
    expect(r.suggestions).toHaveLength(2);
    expect((await fund('Đà Lạt')).contributed + (await fund('Hội An')).contributed).toBe(0);
  });

  it('người không có trong quỹ, quỹ không có, số tiền quá lớn: không ghi', async () => {
    const { chat, fund, txs } = await setup();
    expect((await chat('Minh vừa góp quỹ 500k')).reply).toContain('chưa có người tên này');
    expect((await chat('góp quỹ Hội An 500k')).reply).toContain('Chưa có quỹ nào tên "Hội An"');
    expect((await chat('mình góp quỹ 400 triệu')).reply).toContain('lớn hơn bình thường nên Ví chưa ghi');
    expect((await fund('Đà Lạt')).contributed).toBe(0);
    expect(await txs()).toHaveLength(0);
  });

  it('N06: hỏi quỹ không có thì nói không có, không trả số của quỹ khác', async () => {
    const { chat } = await setup();
    const r = await chat('quỹ Hội An còn bao nhiêu');
    expect(r.reply).toContain('Chưa có quỹ nào tên "Hội An"');
    expect(r.reply).not.toContain('còn 0đ');
  });

  it('câu không phải góp quỹ vẫn đi đường cũ', async () => {
    const { chat } = await setup();
    expect((await chat('quỹ Đà Lạt còn bao nhiêu')).reply).toMatch(/^Quỹ "Đà Lạt" còn/);
    expect((await chat('có nên góp quỹ đầu tư 5 triệu không')).reply).not.toContain('Đã ghi');
  });
});

describe('N23: khoản nhỏ không chuyển sang trả góp', () => {
  it('"khoản cà phê 45k sáng nay chuyển sang trả góp 3 tháng": từ chối, không tạo khoản mới', async () => {
    const { chat, txs } = await setup([]);
    const r = await chat('khoản cà phê 45k sáng nay chuyển sang trả góp 3 tháng');
    expect(r.tx_change ?? null).toBeNull();
    expect(r.installment_draft ?? null).toBeNull();
    expect(r.reply).toContain('Khoản 45.000đ dưới 100.000đ nên không chia trả góp được');
    expect(await txs()).toHaveLength(0);
  });
});

describe('tên người góp', () => {
  it('"mình góp" không nhầm thành viên tên Minh; gõ không dấu vẫn nhận ra Tùng', async () => {
    const { chat } = await setup([{ title: 'Đà Lạt', members: ['Minh', 'Tùng'] }]);
    expect((await chat('mình góp quỹ 200k')).reply).toContain('Đã ghi bạn góp 200.000đ');
    expect((await chat('Minh vừa góp quỹ 300k')).reply).toContain('Đã ghi Minh góp 300.000đ');
    expect((await chat('tung vua gop quy 100k')).reply).toContain('Đã ghi Tùng góp 100.000đ');
  });
});
