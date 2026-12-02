import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { CATEGORY_LABELS, DEFAULT_CATEGORY_KEYS, parseCsvAmount, parseCsvDate, parseTransactionsCsv } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { addDays, addMonths, currentMonthVN, firstDayOfMonth, todayVN } from '../src/lib/time';

const CATS = DEFAULT_CATEGORY_KEYS.map((key) => ({ key, label: CATEGORY_LABELS[key] }));
const RANGE = { from: '2025-11-01', to: '2026-11-28' };
const HEADER = 'date,amount,category,merchant,description';

describe('parseTransactionsCsv (FLOW 1.4 bước 3A)', () => {
  it('đọc đúng định dạng của FLOW, kể cả ô có dấu phẩy trong ngoặc kép', () => {
    const csv = `${HEADER}\n2026-11-01,45000,Ăn uống,Grab Food,Cơm trưa\n2026-11-02,"1.250.000",Mua sắm,"Shopee, Mall","Áo ""basic"""\n`;
    const r = parseTransactionsCsv(csv, CATS, RANGE);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { line: 2, date: '2026-11-01', amount: 45_000, category: 'food', merchant: 'Grab Food', description: 'Cơm trưa' },
      { line: 3, date: '2026-11-02', amount: 1_250_000, category: 'shopping', merchant: 'Shopee, Mall', description: 'Áo "basic"' },
    ]);
  });

  it('chấp nhận BOM, CRLF, dấu ; của Excel, danh mục không dấu và theo key, cột merchant/description bỏ trống', () => {
    const csv = `﻿date;amount;category\r\n01/11/2026;45.000đ;an uong\r\n2026-11-3;30000;transport\r\n\r\n`;
    const r = parseTransactionsCsv(csv, CATS, RANGE);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((t) => [t.date, t.amount, t.category, t.merchant])).toEqual([
      ['2026-11-01', 45_000, 'food', null],
      ['2026-11-03', 30_000, 'transport', null],
    ]);
  });

  it('báo từng dòng sai, đúng số dòng trong file', () => {
    const csv = [HEADER, '2026-11-01,45000,Ăn uống,,', '2026-02-30,1000,Ăn uống,,', '2026-11-02,-5000,Ăn uống,,', '2026-11-02,abc,Ăn uống,,', '2026-11-02,5000,Cafe,,', '2026-12-01,5000,Khác,,', '2025-10-31,5000,Khác,,'].join('\n');
    const r = parseTransactionsCsv(csv, CATS, RANGE);
    expect(r.rows).toHaveLength(1);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(r.errors[0]!.message).toMatch(/^Dòng 3: ngày "2026-02-30" không hợp lệ/);
    expect(r.errors[3]!.message).toBe('Dòng 6: danh mục "Cafe" không có trong ngân sách.');
    expect(r.errors[4]!.message).toMatch(/chưa tới/);
    expect(r.errors[5]!.message).toMatch(/cũ quá/);
  });

  it('lỗi cả file: thiếu cột, chỉ có tiêu đề, file trống, sai mã hoá', () => {
    expect(parseTransactionsCsv('ngay,tien\n2026-11-01,5000', CATS, RANGE).errors[0]!.message).toMatch(/thiếu cột amount, category/);
    expect(parseTransactionsCsv(`${HEADER}\n`, CATS, RANGE).errors[0]!.message).toMatch(/chỉ có dòng tiêu đề/);
    expect(parseTransactionsCsv('', CATS, RANGE).errors[0]!.message).toMatch(/File trống/);
    expect(parseTransactionsCsv(`${HEADER}\n2026-11-01,5000,�n u�ng`, CATS, RANGE).errors[0]!.message).toMatch(/UTF-8/);
  });

  it('nhận tiêu đề tiếng Việt và giữ nguyên ô có xuống dòng trong ngoặc kép', () => {
    const csv = 'Ngày,Số tiền,Danh mục,Nơi chi,Ghi chú\n2026-11-05,20000,Khác,,"dòng 1\ndòng 2"\n2026-11-06,10000,Khác,,x';
    const r = parseTransactionsCsv(csv, CATS, RANGE);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((t) => [t.line, t.description])).toEqual([
      [2, 'dòng 1\ndòng 2'],
      [4, 'x'],
    ]);
  });

  it('parseCsvDate / parseCsvAmount', () => {
    expect(parseCsvDate('2026-11-01')).toBe('2026-11-01');
    expect(parseCsvDate('1/2/2026')).toBe('2026-02-01');
    expect(parseCsvDate('2026/11/01')).toBeNull();
    expect(parseCsvAmount('45 000 VND')).toBe(45_000);
    expect(parseCsvAmount('0')).toBeNull();
    expect(parseCsvAmount('1,250,000')).toBe(1_250_000);
    expect(parseCsvAmount('45000.5')).toBeNull(); // không đoán phần lẻ
    expect(parseCsvAmount('4.50')).toBeNull();
  });
});

describe('POST /api/transactions/import', () => {
  let app: ReturnType<typeof createApp>['app'];
  let H: Record<string, string>;
  const month = currentMonthVN();
  const today = todayVN();
  const csv = (rows: string[]) => [HEADER, ...rows].join('\n');
  const post = (body: string, type = 'text/csv') => request(app).post('/api/transactions/import').set(H).set('content-type', type).send(body);

  beforeEach(async () => {
    app = createApp({ cfg: loadConfig({ DEMO_MODE: 'true' }) }).app;
    const r = await request(app).post('/api/auth/register').send({ name: 'Hà', email: 'ha@example.com', password: 'abc123' });
    H = { authorization: `Bearer ${r.body.token}` };
    await request(app)
      .post('/api/budget')
      .set(H)
      .send({ month, items: [{ key: 'food', limit: 2_000_000, priority: 2 }, { key: 'custom_thu-cung', label: 'Thú cưng', icon: 'paw', limit: 300_000, priority: 1 }] })
      .expect(200);
  });

  it('201: lưu mọi dòng, Tổng quan cộng đúng, nhận cả danh mục tự tạo', async () => {
    const r = await post(csv([`${today},45000,Ăn uống,Grab Food,Cơm trưa`, `${firstDayOfMonth(month)},120000,Thú cưng,Pet Mart,Hạt cho mèo`])).expect(201);
    expect(r.body).toEqual({ added: 2, skipped: 0, months: [month] });
    const d = await request(app).get('/api/dashboard').set(H).expect(200);
    const spent = Object.fromEntries(d.body.categories.map((c: { key: string; spent: number }) => [c.key, c.spent]));
    expect(spent).toMatchObject({ food: 45_000, 'custom_thu-cung': 120_000 });
  });

  it('nhận giao dịch tháng trước (trong 12 tháng), Tổng quan tháng đó có số', async () => {
    const prev = addMonths(month, -1);
    const r = await post(csv([`${prev}-15,80000,Ăn uống,,`])).expect(201);
    expect(r.body.months).toEqual([prev]);
    const d = await request(app).get(`/api/dashboard?month=${prev}`).set(H).expect(200);
    expect(d.body.totalSpent).toBe(80_000);
  });

  it('400 khi có một dòng sai: không lưu dòng nào, báo dòng đầu tiên', async () => {
    const r = await post(csv([`${today},45000,Ăn uống,,`, `${addDays(today, 1)},5000,Ăn uống,,`, `${today},5000,Cafe,,`])).expect(400);
    expect(r.body.error.code).toBe('invalid_csv');
    expect(r.body.error.message).toMatch(/^File không đúng định dạng\. Dòng 3: ngày .* chưa tới.* \(và 1 lỗi khác\)$/);
    const d = await request(app).get('/api/dashboard').set(H).expect(200);
    expect(d.body.totalSpent).toBe(0);
  });

  it('415 khi không gửi text/csv; 401 khi chưa đăng nhập', async () => {
    await post('{"a":1}', 'application/json').expect(415);
    await request(app).post('/api/transactions/import').set('content-type', 'text/csv').send(csv([`${today},1000,Khác,,`])).expect(401);
  });
});

describe('POST /api/transactions: tên nơi, ngày, ghi chú (FLOW 2.2)', () => {
  let built: ReturnType<typeof createApp>;
  let app: ReturnType<typeof createApp>['app'];
  const H = { 'x-demo-user': 'demo1' };
  const today = todayVN();
  beforeEach(() => {
    built = createApp({ cfg: loadConfig() });
    app = built.app;
  });

  it('lưu merchant / date / description; ô trống thành null', async () => {
    const first = firstDayOfMonth(currentMonthVN());
    const r = await request(app).post('/api/transactions').set(H).send({ amount: 45_678, category: 'food', merchant: ' Grab Food ', date: first, description: '' }).expect(201);
    expect(r.body.transaction).toMatchObject({ amount: 45_678, category: 'food', date: first });
    const saved = (await built.deps.repo.listTransactions('u_demo1', first, today)).find((t) => t.id === r.body.transaction.id);
    expect(saved).toMatchObject({ merchant: 'Grab Food', description: null, date: first });
  });

  it('400 với ngày tương lai, ngày trước 3 ngày cuối tháng trước, ngày sai', async () => {
    const first = firstDayOfMonth(currentMonthVN());
    const from = addDays(first, -3);
    for (const date of [addDays(today, 1), addDays(first, -4)]) {
      const r = await request(app).post('/api/transactions').set(H).send({ amount: 1_000, category: 'food', date }).expect(400);
      expect(r.body.error.message).toBe(`Chỉ thêm được khoản chi từ ngày ${from.slice(8, 10)}/${from.slice(5, 7)} (vài ngày cuối tháng trước) tới hôm nay`);
    }
    await request(app).post('/api/transactions').set(H).send({ amount: 1_000, category: 'food', date: '2026-02-30' }).expect(400);
  });

  it('QC 01/12 S20: ghi bù được khoản của 3 ngày cuối tháng trước, khoản đó thuộc tháng trước', async () => {
    const prevLast = addDays(firstDayOfMonth(currentMonthVN()), -1);
    const r = await request(app).post('/api/transactions').set(H).send({ amount: 12_345, category: 'food', date: prevLast }).expect(201);
    expect(r.body.transaction.date).toBe(prevLast);
    await request(app).patch(`/api/transactions/${r.body.transaction.id}`).set(H).send({ amount: 12_000 }).expect(200);
  });
});
