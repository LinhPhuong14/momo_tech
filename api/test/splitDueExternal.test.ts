import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays, todayVN } from '../src/lib/time';

// #14 (Linh 02/12, biên bản 29/11): người ngoài MoMo đặt một lần, nhãn "(ngoài MoMo)", tránh trùng tên; hạn trả + nhắc tính lúc đọc
async function setup() {
  const repo = new MemoryRepo();
  const { app } = createApp({ cfg: loadConfig(), repo });
  const reg = await request(app).post('/api/auth/register').send({ name: 'Linh', email: `sd${Math.random()}@example.com`, password: 'matkhau1' }).expect(201);
  const H = { Authorization: `Bearer ${reg.body.token}` };
  const payee = { bankCode: 'VCB', account: '0123456789', name: 'Linh' };
  const mk = (b: object) => request(app).post('/api/splits').set(H).send({ payee, ...b });
  return { app, repo, H, mk };
}

describe('người ngoài MoMo', () => {
  it('đặt khi tạo; lần chia sau tự nhận theo lần trước; danh bạ và câu nhắc biết kênh', async () => {
    const { app, H, mk } = await setup();
    await mk({ title: 'Cà phê', total: 90_000, members: [{ name: 'Hùng', amount: 30_000, external: true }, { name: 'Lan', amount: 30_000 }] }).expect(201);
    const s2 = (await mk({ title: 'Lẩu', total: 400_000, members: [{ name: 'hùng', amount: 100_000 }, { name: 'Lan', amount: 100_000 }] }).expect(201)).body;
    expect(s2.members.find((m: { name: string }) => m.name === 'hùng').external).toBe(true);
    expect(s2.members.find((m: { name: string }) => m.name === 'Lan').external).toBe(false);
    const people = (await request(app).get('/api/splits/people').set(H)).body.people;
    expect(people.find((p: { name: string }) => p.name.toLowerCase() === 'hùng').external).toBe(true);
    const { reminders } = (await request(app).get('/api/splits').set(H)).body;
    expect(reminders.find((r: { name: string }) => r.name === 'hùng').channel).toBe('message');
    expect(reminders.find((r: { name: string }) => r.name === 'Lan').channel).toBe('momo');
  });

  it('đặt một lần cho một người: áp cho mọi khoản chia của người đó', async () => {
    const { app, H, mk } = await setup();
    await mk({ title: 'A', total: 90_000, members: [{ name: 'Nam', amount: 30_000 }] }).expect(201);
    await mk({ title: 'B', total: 90_000, members: [{ name: 'nam ', amount: 30_000 }] }).expect(201);
    const r = (await request(app).post('/api/splits/people/external').set(H).send({ name: 'Nam', external: true }).expect(200)).body;
    expect(r.people[0]).toMatchObject({ external: true, count: 2 });
    const all = (await request(app).get('/api/splits').set(H)).body.splits;
    expect(all.every((s: { members: { external: boolean }[] }) => s.members[0]!.external)).toBe(true);
    await request(app).post('/api/splits/people/external').set(H).send({ name: 'Không có', external: true }).expect(404);
  });

  it('trùng tên trong một khoản chia bị chặn', async () => {
    const { mk } = await setup();
    expect((await mk({ title: 'A', total: 90_000, members: [{ name: 'Nam', amount: 30_000 }, { name: 'nam', amount: 30_000 }] }).expect(400)).body.error.code).toBe('duplicate_member');
  });
});

describe('hạn trả', () => {
  it('đặt khi tạo, đổi hoặc bỏ; ngoài khoảng thì 400', async () => {
    const { app, H, mk } = await setup();
    const today = todayVN();
    const s = (await mk({ title: 'Lẩu', total: 400_000, dueDate: addDays(today, 3), members: [{ name: 'Nam', amount: 100_000 }] }).expect(201)).body;
    expect(s).toMatchObject({ due_date: addDays(today, 3), due_in_days: 3 });
    const moved = (await request(app).patch(`/api/splits/${s.id}`).set(H).send({ dueDate: today }).expect(200)).body;
    expect(moved.due_in_days).toBe(0);
    const { reminders } = (await request(app).get('/api/splits').set(H)).body;
    expect(reminders[0]).toMatchObject({ due_soon: true, overdue: false, due_date: today });
    expect(reminders[0].message).toContain('Hôm nay là hạn trả');
    expect((await request(app).patch(`/api/splits/${s.id}`).set(H).send({ dueDate: null }).expect(200)).body.due_date).toBeNull();
    expect((await request(app).patch(`/api/splits/${s.id}`).set(H).send({ dueDate: addDays(today, -1) }).expect(400)).body.error.code).toBe('invalid_due_date');
    expect((await mk({ title: 'X', total: 90_000, dueDate: addDays(today, 61), members: [{ name: 'Nam', amount: 30_000 }] }).expect(400)).body.error.code).toBe('invalid_due_date');
  });

  it('quá hạn: nhắc đứng đầu, câu nhắc và trợ lý nói đã quá bao nhiêu ngày', async () => {
    const { app, repo, H, mk } = await setup();
    const today = todayVN();
    const late = (await mk({ title: 'Lẩu', total: 400_000, members: [{ name: 'Nam', amount: 100_000, external: true }] }).expect(201)).body;
    await mk({ title: 'Cà phê', total: 90_000, members: [{ name: 'Lan', amount: 30_000 }] }).expect(201);
    // Hạn đã qua (đặt thẳng vào kho vì API không cho đặt hạn trong quá khứ)
    const userId = (await request(app).get('/api/me').set(H)).body.id as string;
    await repo.updateSplit(userId, late.id, { dueDate: addDays(today, -2) });
    const { reminders } = (await request(app).get('/api/splits').set(H)).body;
    expect(reminders[0]).toMatchObject({ name: 'Nam', overdue: true, channel: 'message' });
    expect(reminders[0].message).toContain('được 2 ngày rồi');
    const b = (await request(app).post('/api/chat').set(H).send({ message: 'ai chưa trả tiền lẩu', session_id: 's' }).expect(200)).body;
    expect(b.reply).toContain('quá hạn 2 ngày');
    expect(b.reply).toContain('Nam (ngoài MoMo) 100.000đ');
  });
});
