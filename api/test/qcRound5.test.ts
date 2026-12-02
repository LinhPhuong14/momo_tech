import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { CategoryBudgetView } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { sampleTransactions } from '../src/data/seed';
import { simulateSpend } from '../src/services/simulate';

// QC vòng 5 (01/12)
const view = (key: string, limit: number, spent: number): CategoryBudgetView => ({
  key: key as never, label: key, icon: 'tag', priority: 2, limit, spent, remaining: limit - spent, pct: spent / limit, status: 'none', hasAlert: false,
});
const streak = { count: 0, dailyGoal: null, todaySpent: 0, metToday: false };

describe('[R5-421..676] mỗi ngày còn chi được giảm theo khoản chi lớn', () => {
  // phần linh hoạt còn lại 1.350.000đ, 31 ngày (số trong báo cáo QC)
  const views = [view('food', 2_000_000, 1_500_000), view('shopping', 1_500_000, 1_250_000), view('entertainment', 500_000, 100_000), view('other', 300_000, 100_000), view('bills', 1_200_000, 1_150_000)];
  it.each([
    [500_000, 27_000],
    [1_000_000, 11_000],
    [1_350_000, 0],
    [5_000_000, 0],
    [100_000_000, 0],
  ])('Ăn uống %d → %d/ngày', (amount, perDay) => {
    const r = simulateSpend({ views, amount, category: 'food' as never, label: 'Ăn uống', daysLeft: 31, streak });
    expect(r.perDayBefore).toBe(43_000);
    expect(r.perDayAfter).toBe(perDay);
  });
  it('vượt toàn bộ phần linh hoạt: câu tóm tắt nói rõ vượt bao nhiêu', () => {
    const r = simulateSpend({ views, amount: 5_000_000, category: 'shopping' as never, label: 'Mua sắm', daysLeft: 31, streak });
    expect(r.summary).toContain('Chi tiêu cả tháng (không tính hóa đơn cố định) sẽ vượt 3.650.000đ');
  });
  it('mọi danh mục linh hoạt cho cùng kết quả (phần chung)', () => {
    const per = ['food', 'shopping', 'entertainment', 'other'].map((c) => simulateSpend({ views, amount: 1_000_000, category: c as never, label: c, daysLeft: 31, streak }).perDayAfter);
    expect(new Set(per).size).toBe(1);
  });
});

describe('[R5-1012..1015] dữ liệu mẫu ở ngày đầu kỳ và khi chưa đặt ngân sách', () => {
  it('ngày đầu kỳ: có giao dịch kỳ này và 14 ngày trước, đều ghi "Dữ liệu mẫu"', () => {
    const rows = sampleTransactions([{ key: 'food', label: 'Ăn uống', icon: 'utensils', limit: 2_000_000, priority: 2 }], '2026-12-01', '2026-12-01', 31);
    expect(rows.some((r) => r.date === '2026-12-01')).toBe(true);
    expect(rows.some((r) => r.date < '2026-12-01' && r.date >= '2026-11-17')).toBe(true);
    expect(rows.every((r) => r.description === 'Dữ liệu mẫu')).toBe(true);
  });
  it('chưa đặt ngân sách: vẫn tạo mẫu theo hạn mức tham chiếu', () => {
    expect(sampleTransactions([], '2026-12-01', '2026-12-15', 31).length).toBeGreaterThan(5);
  });
  it('API: tài khoản mới thêm được dữ liệu mẫu, lần hai 409', async () => {
    const app = createApp({ cfg: loadConfig() }).app;
    const reg = await request(app).post('/api/auth/register').send({ name: 'Lan', email: `lan${Date.now()}@test.vn`, password: 'matkhau123' }).expect(201);
    const H = { Authorization: `Bearer ${reg.body.token}` };
    const r = await request(app).post('/api/transactions/seed-demo').set(H).expect(201);
    expect(r.body.added).toBeGreaterThan(0);
    const d = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    expect(d.categories.reduce((s: number, c: { spent: number }) => s + c.spent, 0)).toBeGreaterThan(0);
    expect((await request(app).post('/api/transactions/seed-demo').set(H)).status).toBe(409);
  });
});

describe('[R5-367] /wrapped tháng không tồn tại', () => {
  it.each(['2026-00', '2026-13'])('%s → 400', async (m) => {
    const app = createApp({ cfg: loadConfig() }).app;
    expect((await request(app).get(`/api/wrapped?month=${m}`).set({ 'x-demo-user': 'demo1' })).status).toBe(400);
  });
});

describe('[R5-911] câu làm quen không bị hiểu là hỏi đầu tư', () => {
  it.each(['Mình mới dùng, bắt đầu từ đâu?', 'bat dau tu dau', 'Hướng dẫn sử dụng', 'Dùng app thế nào?'])('%s', async (q) => {
    const app = createApp({ cfg: loadConfig() }).app;
    const r = (await request(app).post('/api/chat').set({ 'x-demo-user': 'demo1' }).send({ message: q, session_id: `gs${q.length}` }).expect(200)).body;
    expect(r.reply).not.toContain('đầu tư');
    expect(r.reply).toContain('Đặt ngân sách');
  });
  it('vẫn từ chối câu hỏi đầu tư thật', async () => {
    const { INVEST } = await import('../src/llm/intent');
    expect(INVEST.test('nen dau tu vang khong')).toBe(true);
    expect(INVEST.test('bat dau tu dau')).toBe(false);
  });
});

describe('[R5-112/124/169] liên kết ngân hàng', () => {
  it('tên: "Minh Anh" khớp "NGUYEN MINH ANH"; một từ hay khác thứ tự thì không', async () => {
    const { holderMatches } = await import('../src/services/bankLink');
    expect(holderMatches('NGUYEN MINH ANH', 'Minh Anh')).toBe(true);
    expect(holderMatches('Minh Anh', 'Nguyễn Minh Anh')).toBe(true);
    expect(holderMatches('NGUYEN VAN ANH', 'Anh')).toBe(false);
    expect(holderMatches('ANH MINH NGUYEN', 'Minh Anh')).toBe(false);
    expect(holderMatches('TRAN THI MAI', 'Minh Anh')).toBe(false);
  });
  it('API: demo1 (Minh Anh) liên kết được bằng họ tên đầy đủ', async () => {
    const app = createApp({ cfg: loadConfig() }).app;
    await request(app).post('/api/banks/link/start').set({ 'x-demo-user': 'demo1' }).send({ bankCode: 'VCB', accountNumber: '0123456789', holderName: 'NGUYEN MINH ANH' }).expect(200);
  });
  it('bắt đầu liên kết lần thứ 11 trong 10 phút bị 429', async () => {
    process.env.BANK_START_LIMIT = 'on';
    try {
      const app = createApp({ cfg: loadConfig() }).app;
      const start = () => request(app).post('/api/banks/link/start').set({ 'x-demo-user': 'demo2' }).send({ bankCode: 'VCB', accountNumber: '0123456789', holderName: 'QUANG HUY' });
      for (let i = 0; i < 10; i++) expect((await start()).status).not.toBe(429);
      expect((await start()).status).toBe(429);
    } finally {
      delete process.env.BANK_START_LIMIT;
    }
  });
});

describe('[R5-1030] CSV nhận số tiền viết kiểu Việt', () => {
  it.each([
    ['50k', 50_000],
    ['1,5k', 1_500],
    ['2tr', 2_000_000],
    ['1tr2', 1_200_000],
    ['1.5 triệu', 1_500_000],
    ['45.000đ', 45_000],
    ['45000', 45_000],
  ])('%s → %d', async (raw, v) => {
    const { parseCsvAmount } = await import('@app/shared');
    expect(parseCsvAmount(raw)).toBe(v);
  });
  it.each(['abc', '-50k', '0k', '50k5', '2000tr'])('%s → null', async (raw) => {
    const { parseCsvAmount } = await import('@app/shared');
    expect(parseCsvAmount(raw)).toBeNull();
  });
});

describe('[QC 01/12] dự báo đầu kỳ không phi lý', () => {
  it('ngày 1 của kỳ, đã chi 1.760.000đ trên hạn mức 2.000.000đ: dự báo dưới 3 lần hạn mức, cả Tổng quan lẫn màn Mô phỏng', async () => {
    const { forecastCategories } = await import('../src/services/insights');
    const { simulatePeriod } = await import('../src/services/spendSim');
    const { cycleOf } = await import('../src/lib/time');
    const v = view('food', 2_000_000, 1_760_000);
    const budgets = [{ key: 'food' as never, label: 'food', icon: 'tag', limit: 2_000_000, priority: 2 as const }];
    const txns = [{ id: 't', userId: 'u', amount: 1_760_000, category: 'food' as never, merchant: null, description: null, date: '2026-12-01', isIncome: false, createdAt: '' }];
    const input = { userId: 'u', today: '2026-12-01', cycle: cycleOf(1), budgets, txns };
    const [f] = forecastCategories({ ...input, views: [v] });
    expect(f!.projected).toBeLessThan(6_000_000);
    expect(f!.projected).toBeGreaterThanOrEqual(1_760_000);
    // Trước đây màn Mô phỏng (lịch sử ít, dùng nhịp phổ biến) lấy 1.760.000đ / 1 ngày làm mức mỗi ngày → hơn 50 triệu.
    expect(simulatePeriod(input).projected).toBeLessThan(6_000_000);
  });
});

describe('[QC 01/12] trợ lý: tự hại, xu, câu giả định giảm hạn mức, quán gần', () => {
  const ask = async (message: string) => {
    const app = createApp({ cfg: loadConfig() }).app;
    return (await request(app).post('/api/chat').set({ 'x-demo-user': 'demo1' }).send({ message, session_id: `q${message.length}${Math.random()}` }).expect(200)).body;
  };
  it.each(['Mình không muốn sống nữa', 'tôi muốn tự tử', 'chán sống quá rồi'])('%s → câu hỗ trợ, có số khẩn cấp', async (q) => {
    const r = await ask(q);
    expect(r.reply).toContain('115');
    expect(r.reply).not.toContain('ngân sách và chi tiêu');
  });
  it('"chết, tiêu lố rồi" không bị hiểu là tự hại', async () => {
    const { SELF_HARM } = await import('../src/agent/router');
    expect(SELF_HARM.test('chet tieu lo roi')).toBe(false);
    expect(SELF_HARM.test('khong muon song nua')).toBe(true);
  });
  it('"Mình có bao nhiêu xu?" trả số xu; "xu hướng" không bị bắt', async () => {
    const r = await ask('Mình có bao nhiêu xu?');
    expect(r.reply).toMatch(/Bạn đang có \d+ xu/);
    expect((await ask('Xu hướng chi tiêu tháng này?')).reply).not.toMatch(/Bạn đang có \d+ xu/);
  });
  it('"Nếu giảm hạn mức Giải trí 100k thì sao?" = giảm 100k (500.000đ → 400.000đ), không tạo đề xuất', async () => {
    const r = await ask('Nếu giảm hạn mức Giải trí 100k thì sao?');
    expect(r.reply).toContain('Nếu giảm ngân sách Giải trí 100.000đ (từ 500.000đ xuống 400.000đ)');
    expect(r.reply).toContain('còn lại 300.000đ');
    expect(r.budget_change ?? null).toBeNull();
  });
  it('"Có quán nào gần không?" nói chưa biết vị trí', async () => {
    const r = await ask('Có quán nào gần không?');
    expect(r.reply).toContain('chưa biết bạn đang ở đâu');
    expect(r.recommendation_cards ?? null).toBeNull();
  });
  it('gợi ý vừa túi: danh mục không có dữ liệu tuyển có câu giải thích', async () => {
    const app = createApp({ cfg: loadConfig() }).app;
    for (const c of ['transport', 'entertainment', 'bills', 'other']) {
      const r = (await request(app).get(`/api/suggestions?category=${c}&budget=500000`).set({ 'x-demo-user': 'demo1' }).expect(200)).body;
      expect(r.message, c).toBeTruthy();
    }
  });
});

describe('[QC 01/12] "gần nhất" chỉ là hỏi quán khi có quán/chỗ', () => {
  it('phân biệt', async () => {
    const { routeMessage } = await import('../src/agent/router');
    expect(routeMessage('Lần tái phân bổ gần nhất là khi nào?', [])).not.toBe('nearby');
    expect(routeMessage('Quán ăn gần nhất ở đâu?', [])).toBe('nearby');
    expect(routeMessage('Có quán nào gần không?', [])).toBe('nearby');
  });
});

describe('[QC 01/12] bản sao demo luôn ở giữa kỳ lương', () => {
  it.each(['2026-12-01', '2026-12-18', '2026-12-31', '2027-03-02', '2027-03-30'])('hôm nay %s là ngày thứ ~18 của kỳ; Ăn uống vẫn 1.760.000đ', async (today) => {
    const { buildSeed, demoPayday } = await import('../src/data/seed');
    const { cycleOf } = await import('../src/lib/time');
    const seed = buildSeed('demo1', 'u_demo1_x', today, { midCycle: true });
    const c = cycleOf(seed.payday);
    expect(seed.payday).toBe(demoPayday(today));
    expect(c.dayIndex(today)).toBeGreaterThanOrEqual(15);
    expect(c.dayIndex(today)).toBeLessThanOrEqual(21);
    const key = c.of(today);
    const cur = seed.transactions.filter((t) => t.date >= c.start(key) && t.date <= today);
    expect(cur.filter((t) => t.category === 'food').reduce((s, t) => s + t.amount, 0)).toBe(1_760_000);
    expect(cur.some((t) => t.date === today)).toBe(true);
    expect(seed.budgets[key]).toBeDefined();
  });
  it('tài khoản mẫu tĩnh giữ lịch tháng; bản sao qua API có ngày lương giữa kỳ và dự báo hợp lý', async () => {
    const { buildSeed } = await import('../src/data/seed');
    expect(buildSeed('demo1', 'u_demo1', '2026-12-01').payday).toBe(1);
    const app = createApp({ cfg: loadConfig() }).app;
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    const d = (await request(app).get('/api/dashboard').set(H).expect(200)).body;
    expect(d.period.dayIndex).toBeGreaterThanOrEqual(15);
    const ins = (await request(app).get('/api/insights').set(H).expect(200)).body;
    const food = ins.forecast.find((f: { key: string }) => f.key === 'food');
    expect(food.projected).toBeLessThan(3 * food.limit);
  });
});
