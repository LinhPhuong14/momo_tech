import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { crc16, transferMemo, vietQrPayload } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { matchIncoming, type OpenDebt } from '../src/services/splitMatch';
import { parseMoney, parseOrderText } from '../src/services/splitParse';

const H = { 'x-demo-user': 'demo1' };
const ORDER = `Chốt đơn trà sữa nha cả nhà
1. Mai - trà sữa trân châu L 45k
2. Nam: 2 ly lục trà 70k
@Hùng hồng trà 35k + topping 10k
Tú 1 bánh mì 25.000
Lan 1tr2
ship 20k
giảm 10k
Tổng 1tr395`;

describe('đọc tin nhắn chốt đơn', () => {
  it('đổi tiền: 45k, 1tr2, 25.000, số trần < 1000 là nghìn', () => {
    expect(parseMoney('45', 'k', undefined)).toBe(45_000);
    expect(parseMoney('1', 'tr', '2')).toBe(1_200_000);
    expect(parseMoney('1', 'tr', '395')).toBe(1_395_000);
    expect(parseMoney('25.000', undefined, undefined)).toBe(25_000);
    expect(parseMoney('30', undefined, undefined)).toBe(30_000);
  });

  it('ra đúng người, đúng tiền, chia đều phí ship và giảm giá, so với tổng', () => {
    const r = parseOrderText(ORDER);
    expect(r.members.map((m) => m.name)).toEqual(['Mai', 'Nam', 'Hùng', 'Tú', 'Lan']);
    // Ship 20k − giảm 10k = 10k chia 5 người: 2k mỗi người.
    expect(r.members.map((m) => m.amount)).toEqual([47_000, 72_000, 47_000, 27_000, 1_202_000]);
    expect(r.sharedFee).toBe(20_000);
    expect(r.sharedDiscount).toBe(10_000);
    expect(r.statedTotal).toBe(1_395_000);
    expect(r.warnings).toEqual([]);
    expect(r.members[0]!.items).toContain('trà sữa trân châu');
    expect(r.members[1]!.items).toBe('2 ly lục trà');
  });

  it('cùng tên cộng dồn; dòng không có tên thì cảnh báo; lệch tổng thì cảnh báo', () => {
    const r = parseOrderText('Mai 30k\nmai: bánh 20k\n45k cho ai đó\nTổng 100k');
    expect(r.members).toHaveLength(1);
    expect(r.members[0]!.amount).toBe(50_000);
    expect(r.warnings.join(' ')).toContain('Chưa rõ tên');
    expect(r.warnings.join(' ')).toContain('khác tổng');
  });
});

describe('VietQR', () => {
  it('CRC16-CCITT-FALSE đúng giá trị kiểm tra chuẩn', () => {
    expect(crc16('123456789')).toBe('29B1');
  });
  it('chuỗi có BIN, số tài khoản, số tiền, nội dung không dấu và CRC ở cuối', () => {
    const p = vietQrPayload({ bankCode: 'VCB', account: '0123456789', amount: 72_000, memo: 'CK7P2 Nam béo' })!;
    expect(p.startsWith('000201010212')).toBe(true);
    expect(p).toContain('0006970436');
    expect(p).toContain('01100123456789');
    expect(p).toContain('0208QRIBFTTA');
    expect(p).toContain('540572000');
    expect(p).toContain('62170813CK7P2 NAM BEO');
    expect(p.slice(-8, -4)).toBe('6304');
    expect(crc16(p.slice(0, -4))).toBe(p.slice(-4));
    expect(vietQrPayload({ bankCode: 'XXX', account: '0123456789' })).toBeNull();
    expect(transferMemo('Trả tiền cơm, Đạt!')).toBe('TRA TIEN COM DAT');
  });
});

describe('đối chiếu tiền về', () => {
  const debts: OpenDebt[] = [
    { splitId: 's1', splitCode: 'CK7P2', splitTitle: 'Trà sữa', memberId: 'm1', name: 'Nam', owed: 72_000 },
    { splitId: 's1', splitCode: 'CK7P2', splitTitle: 'Trà sữa', memberId: 'm2', name: 'Mai', owed: 47_000 },
    { splitId: 's2', splitCode: 'CQ3RT', splitTitle: 'Lẩu', memberId: 'm3', name: 'chị Lan', owed: 250_000 },
  ];
  it('tên ngân hàng đầy đủ + đúng số tiền → tự đánh dấu', () => {
    const r = matchIncoming(debts, { senderName: 'NGUYEN VAN NAM', amount: 72_000, memo: '' });
    expect(r.decision).toBe('auto');
    expect(r.debt?.memberId).toBe('m1');
  });
  it('bỏ xưng hô: "chị Lan" khớp TRAN THI LAN', () => {
    expect(matchIncoming(debts, { senderName: 'TRAN THI LAN', amount: 250_000, memo: '' }).debt?.memberId).toBe('m3');
  });
  it('mã trong nội dung thắng cả khi tên người gửi khác (chuyển hộ)', () => {
    const r = matchIncoming(debts, { senderName: 'PHAM VAN TU', amount: 47_000, memo: 'CK7P2 MAI' });
    expect(r.decision).toBe('auto');
    expect(r.debt?.memberId).toBe('m2');
  });
  it('chỉ khớp số tiền → hỏi xác nhận; không khớp gì → none', () => {
    expect(matchIncoming(debts, { senderName: 'PHAM VAN TU', amount: 47_000, memo: '' }).decision).toBe('confirm');
    expect(matchIncoming(debts, { senderName: 'PHAM VAN TU', amount: 999_000, memo: '' }).decision).toBe('none');
  });
});

describe('API chia tiền nhóm', () => {
  it('tạo từ tin nhắn → QR từng người → tiền về tự đánh dấu → còn lại vào lời nhắc', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
    const parsed = (await request(app).post('/api/splits/parse').set(H).send({ text: ORDER }).expect(200)).body;
    const payee = { bankCode: 'VCB', account: '0123456789', name: 'Minh Anh' };
    await request(app).post('/api/splits').set(H).send({ title: 'Trà sữa', total: 100_000, payee, members: parsed.members }).expect(400);
    const split = (await request(app).post('/api/splits').set(H).send({ title: 'Trà sữa', total: 1_440_000, payee, members: parsed.members }).expect(201)).body;
    expect(split.code).toMatch(/^C[A-Z0-9]{4}$/);
    expect(split.ownShare).toBe(1_440_000 - 1_395_000);
    const nam = split.members.find((m: { name: string }) => m.name === 'Nam');
    expect(nam.memo).toBe(`${split.code} NAM`);
    expect(nam.qr).toContain('540572000');

    const paid = (await request(app).post('/api/splits/incoming').set(H).send({ senderName: 'NGUYEN VAN NAM', amount: 72_000, memo: nam.memo }).expect(200)).body;
    expect(paid.match.decision).toBe('auto');
    expect(paid.match.status).toBe('paid');
    expect(paid.split.members.find((m: { name: string }) => m.name === 'Nam').qr).toBeNull();

    // Trả một phần qua luồng nhận tiền ở /transfers.
    const sug = (await request(app).post('/api/transfers/suggest').set(H).send({ direction: 'in', counterparty: { name: 'TRAN THI MAI', bankCode: 'VCB', account: '1903001234' }, amount: 20_000 }).expect(200)).body;
    expect(sug.suggestion.label).toBe('income_repay');
    const tr = (await request(app).post('/api/transfers').set(H).send({ direction: 'in', counterparty: { name: 'TRAN THI MAI', bankCode: 'VCB', account: '1903001234' }, amount: 20_000, label: 'income_repay', note: `${split.code} MAI` }).expect(201)).body;
    expect(tr.splitMatch.decision).toBe('auto');
    expect(tr.splitMatch.status).toBe('partial');

    const list = (await request(app).get('/api/splits').set(H).expect(200)).body;
    const names = list.reminders.map((x: { name: string }) => x.name);
    expect(names).toEqual(['Mai', 'Hùng', 'Tú', 'Lan']);
    const mai = list.reminders.find((x: { name: string }) => x.name === 'Mai');
    expect(mai.owed).toBe(27_000);
    expect(mai.message).toContain(`${split.code} MAI`);
    expect(list.splits[0].collected).toBe(92_000);

    // Đánh dấu tay và xoá.
    const lanId = split.members.find((m: { name: string }) => m.name === 'Lan').id;
    const after = (await request(app).post(`/api/splits/${split.id}/members/${lanId}`).set(H).send({ paid: true }).expect(200)).body;
    expect(after.members.find((m: { name: string }) => m.name === 'Lan').status).toBe('paid');
    await request(app).delete(`/api/splits/${split.id}`).set(H).expect(204);
  });

  it('đọc ảnh: chưa bật thì 501', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
    await request(app).post('/api/splits/parse-image').set(H).send({ image: 'data:image/png;base64,AAAA' }).expect(501);
  });
});

describe('[SPLIT-PARSE] nhiều người trên một dòng (QC 30/11)', () => {
  const pick = (t: string) => parseOrderText(t).members.map((m) => [m.name, m.amount]);
  it('nhiều tên + tiền trên một dòng, tổng 1tr2 khớp', () => {
    const r = parseOrderText('chia tiền lẩu 1tr2 An 300k Bình 450k Chi 450k');
    expect(r.members.map((m) => [m.name, m.amount])).toEqual([['An', 300_000], ['Bình', 450_000], ['Chi', 450_000]]);
    expect(r.statedTotal).toBe(1_200_000);
    expect(r.warnings).toEqual([]);
  });
  it('"cả nhóm 4 người": chia đều, tên tạm Người 1..4', () => {
    expect(pick('lẩu 1tr2 cả nhóm 4 người')).toEqual([['Người 1', 300_000], ['Người 2', 300_000], ['Người 3', 300_000], ['Người 4', 300_000]]);
  });
  it('"Tiền trà sữa 120k: An, Bình, Chi": không lấy "Tiền" làm tên, chia đều 40k', () => {
    const r = parseOrderText('Tiền trà sữa 120k: An, Bình, Chi');
    expect(r.members.map((m) => [m.name, m.amount])).toEqual([['An', 40_000], ['Bình', 40_000], ['Chi', 40_000]]);
    expect(r.members[0]!.items).toBe('trà sữa');
  });
  it('biên: phần lẻ dồn người đầu; số người quá lớn không chia; dạng cũ vẫn chạy', () => {
    expect(pick('pizza 100k: An, Bình, Chi')).toEqual([['An', 34_000], ['Bình', 33_000], ['Chi', 33_000]]);
    expect(pick('cơm 90k chia 99 người')).toEqual([]);
    expect(pick('Mai - trà sữa 45k\nNam: 2 ly lục trà 70k')).toEqual([['Mai', 45_000], ['Nam', 70_000]]);
  });

  it('số tiền đứng trước tên (QC 01/12): "35k Bình"', () => {
    const pick = (t: string) => parseOrderText(t).members.map((m) => [m.name, m.amount]);
    expect(pick('35k Bình')).toEqual([['Bình', 35_000]]);
    expect(pick('35k Bình\n40k - An')).toEqual([['Bình', 35_000], ['An', 40_000]]);
    expect(pick('35k Bình, 40k An, 50k Chi')).toEqual([['Bình', 35_000], ['An', 40_000], ['Chi', 50_000]]);
    expect(pick('trà sữa 35k cho Bình')).toEqual([['Bình', 35_000]]);
  });
});
