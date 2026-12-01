import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { todayVN } from '../src/lib/time';
import { nonExpenseKind, quantityOf } from '../src/services/capture';
import { ruleCategory } from '../src/services/categorize';
import { normalizeSpokenMoney } from '../src/services/spokenAmount';

/** QC 01/12: nhập giao dịch bằng câu. */
describe('normalizeSpokenMoney', () => {
  it.each([
    ['năm chục cafe', '50 cafe'],
    ['một trăm nghìn ăn sáng', '100 nghìn ăn sáng'],
    ['hai mươi lăm k trà sữa', '25 k trà sữa'],
    ['mười lăm k gửi xe', '15 k gửi xe'],
    ['hai trăm rưỡi bánh', '250 bánh'],
    ['mot tram hai nghin', '120 nghin'],
    ['2 triệu rưỡi mua tủ lạnh', '2,5 triệu mua tủ lạnh'],
    ['2tr rưỡi', '2,5 tr'],
    ['nghìn rưỡi gửi xe', '1,5 nghìn gửi xe'],
    ['cafe 4 5k', 'cafe 45k'],
    ['ba mươi nghìn,\nphở 50', '30 nghìn,\nphở 50'],
  ])('%s → %s', (input, out) => expect(normalizeSpokenMoney(input)).toBe(out));

  it.each(['thứ hai ăn phở 50k', 'năm nay mua xe', 'vé máy bay 2 triệu', 'mua cho ba 200k', 'ngày mốt đi chợ'])('không đổi: %s', (t) => {
    expect(normalizeSpokenMoney(t)).toBe(t);
  });

  it('"máy bay" có dấu không bị đọc thành số bảy', () => {
    expect(normalizeSpokenMoney('vé máy bay năm triệu')).toBe('vé máy bay 5 triệu');
  });
});

describe('quantityOf và nonExpenseKind', () => {
  it.each([
    ['mua 2 ly trà sữa mỗi ly 35k', 2],
    ['3 vé xem phim mỗi vé 90k', 3],
    ['trà sữa 35k x 2', 2],
    ['2 x 35k trà sữa', 2],
    ['2 ly trà sữa 70k', null],
    ['trà sữa 35k', null],
  ])('%s → %s', (t, q) => expect(quantityOf(t)).toBe(q));

  it.each([
    ['hôm nay nhận lương 15 triệu', 'income'],
    ['nhan luong 15 trieu', 'income'],
    ['được lì xì 500k', 'income'],
    ['chị Lan nợ mình 300k', 'debt'],
    ['cho Nam mượn 1 triệu', 'debt'],
    ['chi lan no minh 300k', 'debt'],
    ['mua váy 300k', null],
    ['ăn no 50k', null],
    ['lương thấp nên ăn cơm 30k', null],
  ])('%s → %s', (t, k) => expect(nonExpenseKind(t)).toBe(k));
});

describe('danh mục theo từ khoá mới', () => {
  it.each([
    ['thay nhớt 120k', 'transport'],
    ['bowling 150k', 'entertainment'],
    ['đóng tiền điện thoại 100k', 'bills'],
    ['mua điện thoại 5 triệu', 'shopping'],
    ['mua tủ lạnh', 'shopping'],
    ['quà sinh nhật 300k', 'shopping'],
    ['quà tặng cô giáo', 'shopping'],
    ['đi đám cưới 500k', 'other'],
    ['hôm qua ăn phở', 'food'],
  ])('%s → %s', (t, c) => expect(ruleCategory(t)).toBe(c));
});

describe('POST /transactions/parse', () => {
  const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
  const parse = async (text: string) => (await request(app).post('/api/transactions/parse').set({ 'x-demo-user': 'demo1' }).send({ text }).expect(200)).body;

  it.each([
    ['500đ kẹo', 500],
    ['2 triệu rưỡi mua tủ lạnh', 2_500_000],
    ['cafe 4 5k', 45_000],
    ['mua 2 ly trà sữa mỗi ly 35k', 70_000],
    ['năm chục cafe', 50_000],
    ['một trăm nghìn ăn sáng', 100_000],
  ])('%s → %sđ', async (text, amount) => {
    const r = await parse(text);
    expect(r.items.map((i: { amount: number }) => i.amount)).toEqual([amount]);
    expect(r.message).toBeNull();
  });

  it('khoản thu và khoản nợ không vào bảng ghi chi, có câu giải thích', async () => {
    const income = await parse('hôm nay nhận lương 15 triệu');
    expect(income.items).toEqual([]);
    expect(income.message).toMatch(/tiền bạn nhận/);
    const debt = await parse('chị Lan nợ mình 300k, phở 50k');
    expect(debt.items.map((i: { amount: number }) => i.amount)).toEqual([50_000]);
    expect(debt.message).toMatch(/khoản nợ hoặc cho mượn/);
  });

  it('"hôm qua": ghi đúng hôm qua nếu còn trong kỳ, nếu thuộc kỳ trước thì báo rõ', async () => {
    const r = await parse('hôm qua ăn phở 50k');
    const item = r.items[0];
    if (item.date === todayVN()) expect(r.message).toMatch(/thuộc kỳ trước/);
    else expect(r.message).toBeNull();
  });
});
