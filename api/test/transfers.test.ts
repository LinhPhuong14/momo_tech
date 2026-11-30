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
