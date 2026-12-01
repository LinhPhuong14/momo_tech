import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { formatVND } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { runTool, type ToolEnv } from '../src/agent/tools';
import { buildFinanceContext } from '../src/chat/context';
import { detectTimeAsk } from '../src/chat/timeReply';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays, CALENDAR, cycleOf, weekStartOf } from '../src/lib/time';
import { parseTimeRange, periodRange, resolveTimeArg } from '../src/lib/timeRange';

// Hôm nay thứ Ba 01/12/2026: tuần này 30/11 → 06/12, lấn sang tháng 11
const TODAY = '2026-12-01';
const at = (text: string) => {
  const r = parseTimeRange(text, TODAY);
  return r && [r.from, r.to, r.scope];
};

describe('mốc thời gian trong câu', () => {
  it.each([
    ['hôm nay chi bao nhiêu', ['2026-12-01', '2026-12-01', 'day']],
    ['hom qua minh xai het bao nhieu', ['2026-11-30', '2026-11-30', 'day']],
    ['hôm kia', ['2026-11-29', '2026-11-29', 'day']],
    ['mai được chi bao nhiêu', ['2026-12-02', '2026-12-02', 'day']],
    ['ngày kia', ['2026-12-03', '2026-12-03', 'day']],
    ['thứ 7 này đi chơi được chi bao nhiêu', ['2026-12-05', '2026-12-05', 'day']],
    ['chủ nhật tuần sau', ['2026-12-13', '2026-12-13', 'day']],
    ['thứ hai tuần trước', ['2026-11-23', '2026-11-23', 'day']],
    ['thứ 6 vừa rồi chi gì', ['2026-11-27', '2026-11-27', 'day']],
    ['cuối tuần này', ['2026-12-05', '2026-12-06', 'range']],
    ['tuần này mình chi bao nhiêu', ['2026-11-30', '2026-12-06', 'week']],
    ['tuần trước', ['2026-11-23', '2026-11-29', 'week']],
    ['tuần sau được chi bao nhiêu', ['2026-12-07', '2026-12-13', 'week']],
    ['3 ngày qua', ['2026-11-29', '2026-12-01', 'range']],
    ['mấy bữa nay ăn nhiều quá', ['2026-11-25', '2026-12-01', 'range']],
    ['tháng trước', ['2026-11-01', '2026-11-30', 'month']],
    ['tháng 10', ['2026-10-01', '2026-10-31', 'month']],
    ['ngày 15/11 chi gì', ['2026-11-15', '2026-11-15', 'day']],
    ['ngày 15 tháng 11', ['2026-11-15', '2026-11-15', 'day']],
    ['từ 10/11 đến 20/11', ['2026-11-10', '2026-11-20', 'range']],
    ['từ ngày 1 đến ngày 5', ['2026-12-01', '2026-12-05', 'range']],
  ])('%s', (text, want) => {
    expect(at(text)).toEqual(want);
  });

  it('không có mốc, hay chữ trùng âm (khuyến mãi, 15 ngày ăn chay) → không đoán', () => {
    expect(at('còn bao nhiêu tiền')).toBeNull();
    expect(at('có khuyến mãi gì không')).toBeNull();
    expect(at('ngân sách ăn uống 3 triệu')).toBeNull();
  });

  it('ngày không tồn tại thì bỏ qua; năm gần hôm nay nhất', () => {
    expect(at('31/11')).toBeNull();
    expect(parseTimeRange('ngày 2/1', TODAY)?.from).toBe('2027-01-02');
    expect(parseTimeRange('ngày 28/12', TODAY)?.from).toBe('2026-12-28');
  });

  it('tháng theo kỳ lương: lương ngày 10 thì "tháng này" là 10/11 → 09/12', () => {
    const r = periodRange('this_month', TODAY, cycleOf(10));
    expect([r.from, r.to]).toEqual(['2026-11-10', '2026-12-09']);
    expect(r.label).toContain('kỳ lương này');
  });

  it('tham số tool: from/to đảo ngược được sửa, khoảng quá dài bị cắt', () => {
    expect(resolveTimeArg({ from: '2026-11-20', to: '2026-11-10' }, TODAY)).toMatchObject({ from: '2026-11-10', to: '2026-11-20' });
    const long = resolveTimeArg({ from: '2026-01-01', to: '2026-12-01' }, TODAY)!;
    expect(long.to).toBe('2026-04-02');
    expect(resolveTimeArg({}, TODAY, CALENDAR)).toBeNull();
  });
});

describe('tool có mốc thời gian', () => {
  async function setup() {
    const repo = new MemoryRepo();
    const ctx = await buildFinanceContext(repo, 'u_demo1');
    const y = addDays(ctx.today, -1);
    await repo.addTransactions([
      { userId: 'u_demo1', amount: 123_000, category: 'food', merchant: null, date: y, description: 'test', isIncome: false },
      { userId: 'u_demo1', amount: 77_000, category: 'entertainment', merchant: null, date: y, description: 'test', isIncome: false },
    ]);
    const env = (msg?: string): ToolEnv => ({ repo, userId: 'u_demo1', ctx, userMessage: msg });
    const sumOn = async (from: string, to: string, cat?: string) =>
      (await repo.listTransactions('u_demo1', from, to)).filter((t) => !t.isIncome && (!cat || t.category === cat)).reduce((s, t) => s + t.amount, 0);
    return { repo, ctx, env, y, sumOn };
  }

  it('get_spending: date = hôm qua trả đúng số của hôm qua, không phải cả tháng', async () => {
    const { env, y, sumOn } = await setup();
    const out = JSON.parse((await runTool('get_spending', { date: y }, env())).content);
    expect(out.tu_ngay).toBe(y);
    expect(out.den_ngay).toBe(y);
    expect(out.tong_chi).toBe(formatVND(await sumOn(y, y)));
    expect(out.khoang).toContain('hôm qua');
  });

  it('get_spending: không truyền mốc thì đọc trong câu người dùng', async () => {
    const { env, y } = await setup();
    const out = JSON.parse((await runTool('get_spending', {}, env('hôm qua mình chi bao nhiêu'))).content);
    expect(out.tu_ngay).toBe(y);
    const month = JSON.parse((await runTool('get_spending', {}, env('còn bao nhiêu'))).content);
    expect(month.tu_ngay).toBe(env().ctx.periodStart);
  });

  it('get_spending: tuần lấn sang kỳ trước thì nói phần thuộc kỳ trước (AG-009)', async () => {
    const { env, ctx, sumOn } = await setup();
    const ws = weekStartOf(ctx.today);
    const out = JSON.parse((await runTool('get_spending', { period: 'this_week' }, env())).content);
    expect(out.den_ngay).toBe(ctx.today);
    if (ws < ctx.periodStart && (await sumOn(ws, addDays(ctx.periodStart, -1))) > 0) {
      expect(out.trong_do_thuoc_ky_truoc).toBe(formatVND(await sumOn(ws, addDays(ctx.periodStart, -1))));
    } else {
      expect(out.trong_do_thuoc_ky_truoc).toBeUndefined();
    }
  });

  it('get_spending: khoảng chưa tới thì không có số chi', async () => {
    const { env } = await setup();
    const r = await runTool('get_spending', { period: 'next_week' }, env());
    expect(r.ok).toBe(true);
    expect(r.amounts).toEqual([]);
    expect(JSON.parse(r.content).ghi_chu).toContain('chưa tới');
  });

  it('get_spending_plan: mỗi ngày một mức, hôm nay cùng số với get_streak_status', async () => {
    const { env, ctx } = await setup();
    const plan = JSON.parse((await runTool('get_spending_plan', { period: 'this_week' }, env())).content);
    expect(plan.tung_ngay).toHaveLength(7);
    const streak = JSON.parse((await runTool('get_streak_status', {}, env())).content);
    const todayRow = plan.tung_ngay.find((d: { trang_thai: string }) => d.trang_thai === 'hôm nay');
    expect(todayRow.muc_chi).toBe(streak.muc_tieu_hom_nay);
    expect(plan.hom_nay).toBe(ctx.today);
  });

  it('get_spending_plan: ngày mai, và khoảng quá 31 ngày bị từ chối', async () => {
    const { env, ctx } = await setup();
    const tmr = JSON.parse((await runTool('get_spending_plan', {}, env('mai được chi bao nhiêu'))).content);
    expect(tmr.tu_ngay).toBe(addDays(ctx.today, 1));
    expect(tmr.tung_ngay[0].da_chi).toBeUndefined();
    expect((await runTool('get_spending_plan', { from: addDays(ctx.today, -40), to: ctx.today }, env())).ok).toBe(false);
  });

  it('get_category_status: kèm mốc thì có thêm phần trong khoảng', async () => {
    const { env, y } = await setup();
    const plain = JSON.parse((await runTool('get_category_status', { category: 'food' }, env())).content);
    expect(plain.trong_khoang).toBeUndefined();
    const out = JSON.parse((await runTool('get_category_status', { category: 'food', date: y }, env())).content);
    expect(out.trong_khoang.tu_ngay).toBe(y);
    expect(out.trong_khoang.da_chi_trong_khoang).toBeDefined();
  });

  it('list_recent_transactions: lọc theo ngày', async () => {
    const { env, y } = await setup();
    const out = JSON.parse((await runTool('list_recent_transactions', { date: y, limit: 10 }, env())).content);
    expect(out.giao_dich.length).toBeGreaterThan(0);
    expect(out.giao_dich.every((t: { ngay: string }) => t.ngay === y)).toBe(true);
  });
});

describe('trợ lý không có agent: trả lời đúng khoảng ngày', () => {
  async function chat(message: string) {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    return (await request(app).post('/api/chat').set({ Authorization: `Bearer ${login.body.token}` }).send({ message, session_id: 'time' }).expect(200)).body;
  }

  it('nhận ra câu hỏi theo mốc; câu tháng này, gợi ý, nếu-thì thì không', () => {
    const ctx = { today: TODAY, cycle: CALENDAR, periodStart: '2026-12-01', periodEnd: '2026-12-31' };
    expect(detectTimeAsk('hôm qua chi bao nhiêu', ctx)?.ask).toBe('spent');
    expect(detectTimeAsk('thứ 7 này được chi bao nhiêu', ctx)?.ask).toBe('allowance');
    expect(detectTimeAsk('tháng này còn bao nhiêu', ctx)).toBeNull();
    expect(detectTimeAsk('hôm nay ăn gì', ctx)).toBeNull();
    expect(detectTimeAsk('nếu mai mua giày 500k thì sao', ctx)).toBeNull();
  });

  it('"hôm qua chi bao nhiêu" → số của hôm qua', async () => {
    const r = await chat('hôm qua mình chi bao nhiêu');
    expect(r.reply).toMatch(/^Hôm qua \(/);
  });

  it('AG-003: "hôm nay chi tới 3 triệu 7" → số của hôm nay, tách hóa đơn cố định như màn Thử thách', async () => {
    const r = await chat('ủa sao hôm nay mình chi tới 3 triệu 7 vậy');
    expect(r.reply).toMatch(/^Hôm nay \(Thứ \S+ \d{2}\/\d{2}\) bạn chi [\d.]+đ/);
    expect(r.reply).not.toContain('Tháng này');
  });

  it('AG-027: "mấy bữa nay ăn nhiều quá" → số ăn uống 7 ngày gần nhất', async () => {
    const r = await chat('mấy bữa nay ăn nhiều quá');
    expect(r.reply).toMatch(/^7 ngày gần nhất \(.+\)/);
    expect(r.reply).toContain('Ăn uống');
  });

  it('"tuần này chi bao nhiêu" → nói rõ khoảng ngày', async () => {
    const r = await chat('tuần này mình chi bao nhiêu');
    expect(r.reply).toMatch(/^Tuần này \(\d{2}\/\d{2} → \d{2}\/\d{2}\)/);
  });

  it('"tuần sau được chi bao nhiêu" → tổng mức của tuần sau', async () => {
    const r = await chat('tuần sau được chi bao nhiêu');
    expect(r.reply).toMatch(/^Tuần sau \(07\/12|^Tuần sau \(\d{2}\/\d{2} → \d{2}\/\d{2}\) tổng mức chi khoảng [\d.]+đ/);
  });
});
