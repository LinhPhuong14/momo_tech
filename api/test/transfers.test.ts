import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CATEGORY_LABELS, DEFAULT_CATEGORY_KEYS, type CategoryKey } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { transferHistory } from '../src/data/seed';
import { MemoryRepo } from '../src/data/memoryRepo';
import type { TransactionRow } from '../src/data/types';
import { suggestLabel, type LabelInput } from '../src/services/labelSuggest';

const H = { 'x-demo-user': 'demo1' };
const categories = DEFAULT_CATEGORY_KEYS.map((key) => ({ key: key as CategoryKey, label: CATEGORY_LABELS[key] }));
const history: TransactionRow[] = transferHistory('2026-09-01', '2026-10-31').map((t, i) => ({ ...t, id: String(i), userId: 'u' }));
const base: LabelInput = {
  direction: 'out',
  name: 'PHAM VAN TU',
  counterpartyKey: 'PHAM VAN TU · MB Bank •••• 6655',
  amount: 60_000,
  note: '',
  time: '15:00',
  today: '2026-11-20',
  payday: 1,
  categories,
  history,
};
const s = (over: Partial<LabelInput>) => suggestLabel({ ...base, ...over });

describe('suggestLabel: gợi ý nhãn chuyển khoản', () => {
  it('người đã từng gán nhãn: gợi ý lại đúng nhãn, tin cậy cao, đánh dấu đã học', () => {
    const r = s({ name: 'TRAN THI MAI', counterpartyKey: 'TRAN THI MAI · Vietcombank •••• 1234', amount: 45_000 });
    expect(r.label).toBe('food');
    expect(r.confidence).toBe('high');
    expect(r.learned).toBe(true);
    expect(r.signals[0]!.kind).toBe('counterparty');
    expect(r.signals[0]!.reason).toContain('lần nào cũng gán Ăn uống');
  });

  it('người lạ vào giờ ăn trưa với khoản cỡ bữa ăn → Ăn uống; ngoài giờ → Khác, tin cậy thấp', () => {
    const lunch = s({ time: '12:15' });
    expect(lunch.label).toBe('food');
    expect(lunch.signals[0]!.kind).toBe('time');
    expect(lunch.signals[0]!.reason).toContain('giờ ăn trưa');
    const afternoon = s({ time: '15:00' });
    expect(afternoon.label).toBe('other');
    expect(afternoon.confidence).toBe('low');
    // Khoản quá lớn so với một bữa trưa thì không suy ra Ăn uống.
    expect(s({ time: '12:15', amount: 2_000_000 }).label).toBe('other');
  });

  it('nội dung chuyển khoản thắng khung giờ', () => {
    const r = s({ note: 'tien dien thang 11', amount: 600_000, time: '20:00' });
    expect(r.label).toBe('bills');
    expect(r.alternatives.map((a) => a.label)).toContain('food');
  });

  it('nội dung "quà sinh nhật" → Mua sắm (QC 01/12)', () => {
    expect(s({ note: 'qua sinh nhat Lan', amount: 300_000, time: '20:00' }).label).toBe('shopping');
  });

  it('khoản lặp lại hằng tháng quanh cùng ngày (tiền nhà) → Hóa đơn, kể cả người nhận mới', () => {
    const r = s({ amount: 2_500_000, today: '2026-11-04', name: 'LE THI LAN', counterpartyKey: 'LE THI LAN · BIDV •••• 9999' });
    expect(r.label).toBe('bills');
    expect(r.signals.some((x) => x.kind === 'recurring')).toBe(true);
    // Khoản nhỏ lặp hằng tuần không bị coi là định kỳ tháng.
    expect(s({ name: 'TRAN THI MAI', counterpartyKey: 'TRAN THI MAI · Vietcombank •••• 1234', amount: 45_000 }).signals.some((x) => x.kind === 'recurring')).toBe(false);
  });

  it('khoản thu: lương từ công ty quanh ngày lương, trả lại tiền ăn, hoàn tiền từ sàn', () => {
    const salary = s({ direction: 'in', name: 'CONG TY TNHH SAO VIET', counterpartyKey: 'CONG TY TNHH SAO VIET · ACB •••• 2468', amount: 15_000_000, today: '2026-12-01' });
    expect(salary.label).toBe('income_salary');
    expect(salary.confidence).toBe('high');
    const repay = s({ direction: 'in', name: 'TRAN THI MAI', counterpartyKey: 'TRAN THI MAI · Vietcombank •••• 1234', amount: 45_000, note: 'tra tien com' });
    expect(repay.label).toBe('income_repay');
    const refund = s({ direction: 'in', name: 'SHOPEE', counterpartyKey: 'SHOPEE · Vietcombank •••• 0000', amount: 129_000 });
    expect(refund.label).toBe('income_refund');
    expect(refund.signals.some((x) => x.kind === 'split')).toBe(false);
    // Khoản thu chỉ nhận nhãn thu.
    expect(s({ direction: 'in', note: 'tien dien' }).label.startsWith('income_')).toBe(true);
  });
});

describe('API chuyển khoản (demo)', () => {
  const cp = { name: 'Pham Van Tu', bankCode: 'MB', account: '9988776655' };

  it('gợi ý → chuyển với nhãn khác → lần sau gợi ý nhãn mới (học từ lựa chọn)', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
    const first = (await request(app).post('/api/transfers/suggest').set(H).send({ direction: 'out', counterparty: cp, amount: 60_000, at: '15:00' }).expect(200)).body;
    expect(first.suggestion.label).toBe('other');
    expect(first.counterpartyKey).toBe('PHAM VAN TU · MB Bank •••• 6655');
    expect(first.options.length).toBeGreaterThanOrEqual(6);
    const sent = (
      await request(app).post('/api/transfers').set(H).send({ direction: 'out', counterparty: cp, amount: 60_000, at: '15:00', label: 'transport', suggested_label: 'other' }).expect(201)
    ).body;
    expect(sent.transfer.labelText).toBe('Di chuyển');
    expect(sent.remembered).toContain('lần sau chuyển cho PHAM VAN TU sẽ gợi ý Di chuyển');
    expect(JSON.stringify(sent)).not.toContain('9988776655');
    const again = (await request(app).post('/api/transfers/suggest').set(H).send({ direction: 'out', counterparty: cp, amount: 50_000, at: '15:00' }).expect(200)).body;
    expect(again.suggestion.label).toBe('transport');
    expect(again.suggestion.learned).toBe(true);
    expect(again.history.count).toBe(1);
    const recent = (await request(app).get('/api/transfers/recent').set(H).expect(200)).body;
    expect(recent.recipients[0].name).toBe('PHAM VAN TU');
    expect(recent.recent[0].direction).toBe('out');
  });

  it('khoản thu không tính vào ngân sách chi; nhãn sai chiều bị chặn', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
    const before = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    await request(app).post('/api/transfers').set(H).send({ direction: 'in', counterparty: cp, amount: 500_000, label: 'food' }).expect(400);
    await request(app).post('/api/transfers').set(H).send({ direction: 'out', counterparty: cp, amount: 500_000, label: 'income_gift' }).expect(400);
    await request(app).post('/api/transfers').set(H).send({ direction: 'in', counterparty: cp, amount: 500_000, label: 'income_gift', note: 'li xi' }).expect(201);
    const after = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    expect(after.totalSpent).toBe(before.totalSpent);
  });

  it('khoản chi làm vượt ngân sách trả kèm cảnh báo', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
    const r = (await request(app).post('/api/transfers').set(H).send({ direction: 'out', counterparty: cp, amount: 390_000, label: 'food', at: '12:00' }).expect(201)).body;
    expect(r.alert?.level).toBe('over');
  });
});

describe('QC vòng 3: nội dung phổ biến', () => {
  it.each([
    ['tiền trọ', 'bills'],
    ['tien tro thang 12', 'bills'],
    ['mua áo', 'shopping'],
    ['mua quần jean', 'shopping'],
  ] as const)('"%s" → %s', (note, label) => {
    expect(s({ note, amount: 300_000, time: '20:00' }).label).toBe(label);
  });
});

describe('QC vòng 3: chặn ở lệnh chuyển', () => {
  const mk = () => createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() }).app;
  const send = (app: ReturnType<typeof mk>, body: Record<string, unknown>) =>
    request(app)
      .post('/api/transfers')
      .set(H)
      .send({ direction: 'out', counterparty: { name: 'Pham Van Tu', bankCode: 'MB', account: '9988776655' }, amount: 20_000, label: 'other', at: '15:00', ...body });

  it.each(['1234 5678', '1234-5678', '12345678 ', ' 12345678', '12.345.678'])('số tài khoản "%s" được làm sạch', async (account) => {
    const r = await send(mk(), { counterparty: { name: 'Pham Van Tu', bankCode: 'MB', account } }).expect(201);
    expect(r.body.transfer.counterpartyKey).toMatch(/•••• 5678$/);
  });

  it('một quy tắc số tài khoản: 8 đến 18 chữ số (7 và 19 bị từ chối, 8 và 18 được nhận)', async () => {
    const app = mk();
    for (const account of ['1234567', '1234567890123456789', '4567']) {
      const r = await send(app, { counterparty: { name: 'Pham Van Tu', bankCode: 'MB', account } }).expect(400);
      expect(r.body.error.message).toMatch(/8 đến 18 chữ số/);
    }
    await send(app, { counterparty: { name: 'Pham Van Tu', bankCode: 'MB', account: '12345678' }, amount: 21_000 }).expect(201);
    await send(app, { counterparty: { name: 'Pham Van Tu', bankCode: 'MB', account: '123456789012345678' }, amount: 22_000 }).expect(201);
  });

  it('liên kết ngân hàng và chia tiền dùng cùng quy tắc, có làm sạch dấu cách / chấm / gạch ngang', async () => {
    const app = mk();
    await request(app).post('/api/banks/link/start').set(H).send({ bankCode: 'VCB', accountNumber: '1234567', holderName: 'MINH ANH' }).expect(400);
    await request(app).post('/api/banks/link/start').set(H).send({ bankCode: 'VCB', accountNumber: '1234567890123456789', holderName: 'MINH ANH' }).expect(400);
    await request(app).post('/api/banks/link/start').set(H).send({ bankCode: 'VCB', accountNumber: '0123 456.789', holderName: 'MINH ANH' }).expect(200);
    const split = (payee: object) => request(app).post('/api/splits').set(H).send({ title: 'Lẩu', total: 200_000, payee, members: [{ name: 'Nam', amount: 100_000 }] });
    await split({ bankCode: 'VCB', account: '1234567', name: 'MINH ANH' }).expect(400);
    await split({ bankCode: 'VCB', account: '0123-4567-89', name: 'MINH ANH' }).expect(201);
  });

  it('số toàn góc vẫn bị từ chối', async () => {
    await send(mk(), { counterparty: { name: 'Pham Van Tu', bankCode: 'MB', account: '１２３４５６７８' } }).expect(400);
  });

  it('tên có ký tự NUL không làm lỗi 500; tên chỉ toàn ký tự điều khiển bị từ chối', async () => {
    const app = mk();
    const r = await send(app, { counterparty: { name: 'NGUYEN\u0000VAN', bankCode: 'MB', account: '12345678' } }).expect(201);
    expect(r.body.transfer.counterpartyKey.startsWith('NGUYENVAN ·')).toBe(true);
    await send(app, { counterparty: { name: '\u0000\u0001', bankCode: 'MB', account: '12345678' } }).expect(400);
  });

  it('lệnh giống hệt trong 60 giây: hỏi lại (409), xác nhận thì ghi', async () => {
    const app = mk();
    await send(app, {}).expect(201);
    // Web gửi khoá riêng cho mỗi lần bấm Chuyển: lần bấm sau là lệnh mới, nên route hỏi lại.
    const dup = await send(app, {}).set('Idempotency-Key', 'transfer-second-submit').expect(409);
    expect(dup.body.error.code).toBe('possible_duplicate');
    expect(dup.body.error.message).toMatch(/20\.000đ/);
    await send(app, { confirm_duplicate: true }).expect(201);
    // khác số tiền thì không phải trùng
    await send(app, { amount: 21_000 }).expect(201);
  });

  it('5 lệnh giống hệt đồng thời (không có Idempotency-Key): chỉ 1 lệnh được ghi', async () => {
    const app = mk();
    const rs = await Promise.all(Array.from({ length: 5 }, () => send(app, {})));
    // Các request trùng chờ lần đầu xong rồi nhận lại đúng kết quả đó (cùng id), hoặc bị chặn trùng; chỉ 1 lệnh được ghi.
    const written = new Set(rs.filter((r) => r.status === 201).map((r) => r.body.transfer.id));
    expect(written.size).toBe(1);
    expect(rs.every((r) => r.status === 201 || r.status === 409)).toBe(true);
  });

  it('hạn mức chuyển theo ngày 100.000.000đ', async () => {
    const app = mk();
    await send(app, { amount: 60_000_000 }).expect(201);
    const over = await send(app, { amount: 50_000_000 }).expect(400);
    expect(over.body.error).toMatchObject({ code: 'daily_limit' });
    expect(over.body.error.message).toMatch(/40\.000\.000đ/);
    await send(app, { amount: 40_000_000 }).expect(201);
    expect((await send(app, { amount: 1_000 }).expect(400)).body.error.message).toMatch(/hết hạn mức/);
    // khoản nhận không bị hạn mức chuyển
    await send(app, { direction: 'in', amount: 300_000_000, label: 'income_gift' }).expect(201);
  });

  it('gửi lại liên tục cùng một lệnh: lệnh bị chặn trùng cũng tính vào giới hạn, tới lượt 11 là 429', async () => {
    const app = mk();
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await send(app, {}).set('Idempotency-Key', `repeat-submit-${i}`)).status);
    expect(codes.slice(0, 10)).toEqual([201, 409, 409, 409, 409, 409, 409, 409, 409, 409]);
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  it('quá 10 lệnh trong một phút: 429', async () => {
    const app = mk();
    for (let i = 0; i < 10; i++) await send(app, { amount: 1_000 + i }).expect(201);
    const r = await send(app, { amount: 5_000 }).expect(429);
    expect(r.body.error.code).toBe('too_many_transfers');
  });
});
