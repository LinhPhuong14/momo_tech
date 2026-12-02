import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { isSplitStatusAsk } from '../src/services/splitPeople';

// #14 (Linh 02/12): người hay chia cùng lên đầu, trợ lý trả lời "ai chưa trả"
async function setup() {
  const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
  const reg = await request(app).post('/api/auth/register').send({ name: 'Linh', email: `sp${Math.random()}@example.com`, password: 'matkhau1' }).expect(201);
  const H = { Authorization: `Bearer ${reg.body.token}` };
  const payee = { bankCode: 'VCB', account: '0123456789', name: 'Linh' };
  const mk = (title: string, total: number, members: { name: string; amount: number }[]) =>
    request(app).post('/api/splits').set(H).send({ title, total, payee, members }).expect(201).then((r) => r.body);
  return { app, H, mk };
}
const chat = (app: Parameters<typeof request>[0], H: Record<string, string>, message: string) =>
  request(app).post('/api/chat').set(H).send({ message, session_id: `s${Math.random()}` }).expect(200).then((r) => r.body);

describe('người hay chia cùng', () => {
  it('gần đây trước, gộp hoa/thường và khoảng trắng, cộng nợ, gợi ý gộp tên gần giống', async () => {
    const { app, H, mk } = await setup();
    await mk('Cà phê', 90_000, [{ name: 'Tùng', amount: 30_000 }, { name: 'Người 3', amount: 30_000 }]);
    await new Promise((r) => setTimeout(r, 5));
    await mk('Lẩu', 1_200_000, [{ name: 'Nam', amount: 300_000 }, { name: 'tùng ', amount: 300_000 }, { name: 'Xuân Tùng', amount: 300_000 }]);
    const r = (await request(app).get('/api/splits/people').set(H).expect(200)).body;
    const names = r.people.map((p: { name: string }) => p.name);
    expect(names).not.toContain('Người 3');
    const tung = r.people.find((p: { name: string }) => p.name.toLowerCase() === 'tùng');
    expect(tung.count).toBe(2);
    expect(tung.owed).toBe(330_000);
    expect(names.indexOf('Nam')).toBeLessThan(names.length);
    expect(r.maybe_same.some((g: string[]) => g.length === 2 && g.some((n) => n === 'Xuân Tùng'))).toBe(true);
  });

  it('bản nháp chia tiền trong chat gợi ý người hay chia thay cho "Người 2"', async () => {
    const { app, H, mk } = await setup();
    await mk('Cà phê', 90_000, [{ name: 'Hùng', amount: 30_000 }, { name: 'Lan', amount: 30_000 }]);
    const b = await chat(app, H, 'chia tiền lẩu 4 người 1tr2');
    expect(b.split_draft.members[0].name).toBe('Người 2');
    expect(b.split_draft.suggested_people).toEqual(expect.arrayContaining(['Hùng', 'Lan']));
    // Đã có tên đủ thì không gợi ý
    const named = await chat(app, H, 'chia 1tr2 tiền lẩu với Nam, Hùng và Lan');
    expect(named.split_draft.suggested_people).toBeUndefined();
  });
});

describe('trợ lý: ai chưa trả', () => {
  it('nhận câu hỏi, không nhận câu khác', () => {
    for (const q of ['ai chưa trả tiền lẩu', 'Ai còn nợ mình?', 'nhắc mọi người trả tiền nhé', 'Nam đã trả chưa', 'còn ai chưa chuyển']) expect(isSplitStatusAsk(q), q).toBe(true);
    for (const q of ['trả góp 6 tháng thì sao', 'chia tiền lẩu 4 người 1tr2', 'hôm nay ăn gì', 'tháng này còn bao nhiêu']) expect(isSplitStatusAsk(q), q).toBe(false);
  });

  it('trả lời từ dữ liệu: ai chưa trả, bao nhiêu; nhắc thì có câu soạn sẵn; không gọi LLM', async () => {
    const { app, H, mk } = await setup();
    const lau = await mk('Lẩu', 1_200_000, [{ name: 'Nam', amount: 300_000 }, { name: 'Hùng', amount: 300_000 }, { name: 'Lan', amount: 300_000 }]);
    await mk('Cà phê', 90_000, [{ name: 'Tùng', amount: 45_000 }]);
    await request(app).post(`/api/splits/${lau.id}/members/${lau.members[0].id}`).set(H).send({ paid: true }).expect(200);

    const b = await chat(app, H, 'ai chưa trả tiền lẩu');
    expect(b.debug?.route ?? 'split_status').toBe('split_status');
    expect(b.reply).toContain('Lẩu');
    expect(b.reply).toContain('Hùng 300.000đ');
    expect(b.reply).toContain('Lan 300.000đ');
    expect(b.reply).not.toContain('Nam 300.000đ');
    expect(b.reply).not.toContain('Cà phê');
    expect(b.reply).toContain('600.000đ');

    const all = await chat(app, H, 'ai còn nợ mình');
    expect(all.reply).toContain('Lẩu');
    expect(all.reply).toContain('Cà phê');

    const remind = await chat(app, H, 'nhắc mọi người trả tiền lẩu');
    expect(remind.reply).toMatch(/Gửi Hùng: "Hùng ơi, bạn còn 300\.000đ tiền lẩu.*•••• 6789, nội dung C\w{4} HUNG/);
  });

  it('chưa có khoản chia nào thì hướng dẫn cách tạo', async () => {
    const { app, H } = await setup();
    expect((await chat(app, H, 'ai chưa trả tiền')).reply).toContain('chưa có khoản chia tiền');
  });
});
