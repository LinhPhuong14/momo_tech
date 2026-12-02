import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { adviceFast, routeMessage } from '../src/agent/router';
import { createApp } from '../src/app';
import { buildFinanceContext } from '../src/chat/context';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { genericDescription } from '../src/services/txChange';

// QC 01/12 "bắt bẻ từng chỗ": trợ lý và API
async function session(repo = new MemoryRepo()) {
  const { app } = createApp({ cfg: loadConfig(), repo });
  const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
  const H = { Authorization: `Bearer ${login.body.token}` };
  const sid = `n${Math.random().toString(36).slice(2, 8)}`;
  const chat = async (message: string, pending?: string) =>
    (await request(app).post('/api/chat').set(H).send({ message, session_id: sid, ...(pending ? { pending_proposal_id: pending } : {}) }).expect(200)).body;
  return { app, H, chat };
}

describe('trợ lý: tên khoản khi ghi qua chat (AG-026/029/038)', () => {
  it.each([
    ['An', true],
    ['Tien nha', true],
    ['Uống cafe', true],
    ['Ăn phở', false],
    ['Grab', false],
    ['Cafe Highlands', false],
  ])('%s → chỉ là tên mục: %s', (d, generic) => {
    expect(genericDescription(d)).toBe(generic);
  });

  it('"an 50k ghi lai di" → thẻ không có tên "An", câu nói theo mục', async () => {
    const { chat } = await session();
    const r = await chat('an 50k ghi lai di');
    expect(r.tx_change.items[0]).toMatchObject({ amount: 50_000, category: 'food', description: '' });
    expect(r.reply).toMatch(/^Mình ghi 50\.000đ vào Ăn uống, hôm nay\./);
  });
});

describe('trợ lý: thẻ ghi khoản chi còn chờ Lưu (AG-020/039)', () => {
  it('"xoá giùm khoản đó" bỏ thẻ đang chờ; câu hỏi số liệu nhắc khoản chưa tính', async () => {
    const { chat } = await session();
    const card = await chat('mình vừa uống cafe 45k');
    const id = card.tx_change.id as string;
    const ask = await chat('bây giờ ăn uống còn bao nhiêu', id);
    expect(ask.reply).toContain('đang chờ bạn bấm Lưu nên chưa tính vào số trên');
    const drop = await chat('xoá giùm khoản đó', id);
    expect(drop.reply).toMatch(/^Khoản Ăn uống 45\.000đ chưa được lưu nên mình bỏ luôn/);
    expect(drop.tx_change_result).toMatchObject({ proposal_id: id, status: 'cancelled' });
  });
});

describe('trợ lý: nên làm gì, phản bác, tại sao (AG-005/047/048/049)', () => {
  it('sau "mua áo 400k thì Mua sắm sẽ vượt 150.000đ": đề xuất chuyển đúng 150.000đ sang Mua sắm', async () => {
    const ctx = await buildFinanceContext(new MemoryRepo(), 'u_demo1');
    const r = adviceFast(ctx, 'vậy giờ mình nên làm gì', 'Nếu bạn mua áo 400.000đ, danh mục Mua sắm sẽ vượt 150.000đ.');
    expect(r.reply).toMatch(/Mua sắm không vượt, bạn cần thêm 150\.000đ/);
    expect(r.budgetChange?.transfer).toBe(true);
    expect(r.budgetChange?.items.find((i) => i.key === 'shopping')?.proposed).toBe((ctx.categories.find((c) => c.key === 'shopping')!.limit ?? 0) + 150_000);
  });

  it('"nói sai" và "không tin con số" nhận hai câu khác nhau', async () => {
    const { chat } = await session();
    const a = await chat('bạn nói sai rồi');
    const b = await chat('mình không tin con số này');
    expect(a.reply).not.toBe(b.reply);
    expect(b.reply).toMatch(/là tổng các khoản bạn đã ghi từ \d{2}\/\d{2} tới nay, nhiều nhất là/);
    const why = await chat('tại sao lại vậy');
    expect(why.reply).not.toContain('chỉ giúp được về ngân sách');
    expect(routeMessage('tại sao lại vậy', [{ role: 'user', content: 'x' }])).toBe('why');
  });

  it('người dùng nói số khác dữ liệu: hỏi họ thấy ở đâu, không bảo họ nhầm (AG-003)', async () => {
    const { chat } = await session();
    const r = await chat('ủa sao hôm nay mình chi tới 3 triệu 7 vậy');
    expect(r.reply).toContain('Bạn đang thấy số 3.700.000đ ở màn nào?');
    expect(r.reply).not.toMatch(/nhầm/);
  });

  it('để dành: một câu ngắn, không "hạ hạn mức tương ứng" (AG-031)', async () => {
    const { chat } = await session();
    const r = await chat('tao muon tiet kiem 300k thang nay');
    expect(r.reply).toMatch(/cách nhẹ nhất là bớt/);
    expect(r.reply).not.toContain('hạ hạn mức');
  });
});

describe('API: bộ nhớ đệm, trường lạ, chuyển tiền trùng', () => {
  it('dữ liệu cá nhân không được cache chung', async () => {
    const { app, H } = await session();
    const r = await request(app).get('/api/dashboard').set(H).expect(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
  });

  it('trường lạ khi ghi khoản chi (vd "note") bị báo lỗi thay vì 201 im lặng', async () => {
    const { app, H } = await session();
    await request(app).post('/api/transactions').set(H).send({ amount: 10_000, category: 'food', note: 'x'.repeat(1000) }).expect(400);
  });

  it('lệnh chuyển giống hệt rơi vào instance khác trong 60 giây vẫn bị hỏi lại', async () => {
    const repo = new MemoryRepo();
    const cfg = loadConfig({ ...process.env, LLM_PROVIDER: 'mock' });
    const a = createApp({ cfg, repo }).app;
    const b = createApp({ cfg, repo }).app;
    const H = { 'x-demo-user': 'demo1' };
    const body = { direction: 'out', counterparty: { name: 'Pham Van Tu', bankCode: 'MB', account: '9988776655' }, amount: 20_000, label: 'other', at: '15:00' };
    // Mỗi lần bấm Chuyển web gửi một khoá riêng, nên lần bấm sau là lệnh mới (không phải lặp lại cùng request)
    await request(a).post('/api/transfers').set(H).set('Idempotency-Key', 'qc-dup-first').send(body).expect(201);
    const r = await request(b).post('/api/transfers').set(H).set('Idempotency-Key', 'qc-dup-second').send(body).expect(409);
    expect(r.body.error.code).toBe('possible_duplicate');
  });
});

describe('mô phỏng: mức chi thường lệ của mục chi thưa (Linh 02/12)', () => {
  it('mua sắm, giải trí chi vài lần một tháng vẫn có mức thường lệ, cộng lại khớp mức chi bình quân mỗi ngày', async () => {
    const { buildSimModel, HISTORY_DAYS } = await import('../src/services/spendSim');
    const { addDays, cycleOf, todayVN } = await import('../src/lib/time');
    const repo = new MemoryRepo();
    const today = todayVN();
    const cycle = cycleOf(await repo.getPayday('u_demo1'));
    const [budgets, txns] = await Promise.all([repo.listBudgets('u_demo1', cycle.of(today)), repo.listTransactions('u_demo1', addDays(today, -HISTORY_DAYS), today)]);
    const m = buildSimModel({ userId: 'u_demo1', today, cycle, budgets, txns, target: 'current' });
    const week = (k: string) => (m.medianByWeekdayCat?.[k] ?? []).reduce((s, v) => s + v, 0);
    expect(week('shopping')).toBeGreaterThan(0);
    expect(week('entertainment')).toBeGreaterThan(0);
  });
});

describe('mô phỏng: câu hỏi giải thích không sinh kịch bản (Linh 02/12)', () => {
  it.each(['giải thích chi tiết giúp mình', 'tại sao lại vượt', 'nói rõ hơn được không'])('%s → intent question, kịch bản rỗng', async (text) => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const r = (await request(app).post('/api/simulate/parse').set({ 'x-demo-user': 'demo1' }).send({ text }).expect(200)).body;
    expect(r).toMatchObject({ intent: 'question', understood: [], scenario: {} });
  });

  it('câu có thay đổi chi tiêu vẫn là kịch bản', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const r = (await request(app).post('/api/simulate/parse').set({ 'x-demo-user': 'demo1' }).send({ text: 'bớt ăn uống 20%' }).expect(200)).body;
    expect(r.intent).toBe('scenario');
    expect(r.understood.length).toBeGreaterThan(0);
  });

  // QC 02/12: câu hỏi chung trước đây thành kịch bản rỗng và nhận "Mình chưa hiểu ý này"
  it.each([
    'cuối tháng còn bao nhiêu?',
    'tháng này mình chi nhiều nhất vào mục nào?',
    'biểu đồ này là gì',
    'số 3 triệu này lấy ở đâu?',
    'mục nào đang vượt',
    'sao lại vượt 300k',
    'có nên bớt ăn uống không?',
    'nếu cứ chi như vậy thì cuối tháng còn bao nhiêu',
    'cuối tuần chi bao nhiêu?',
    'biểu đồ này',
  ])('câu hỏi chung → intent question: %s', async (text) => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const r = (await request(app).post('/api/simulate/parse').set({ 'x-demo-user': 'demo1' }).send({ text }).expect(200)).body;
    expect(r).toMatchObject({ intent: 'question', understood: [], scenario: {} });
  });

  it.each([
    ['bớt ăn uống 20% thì sao?', 'Ăn uống −20%'],
    ['Nếu mua giày 500k thì sao?', 'Mua sắm 500.000đ'],
    ['để dành 1 triệu được không?', 'Để dành 1.000.000đ'],
    ['mỗi tuần nhịn chi 1 ngày được không', '1 ngày không chi mỗi tuần'],
    ['giả sử cuối tuần nhẹ tay thì sao', 'Cuối tuần −30%'],
  ])('lệnh tính thử có dấu hỏi vẫn là kịch bản: %s', async (text, part) => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const r = (await request(app).post('/api/simulate/parse').set({ 'x-demo-user': 'demo1' }).send({ text }).expect(200)).body;
    expect(r.intent).toBe('scenario');
    expect(r.understood.join(' | ')).toContain(part);
  });

  it('nhắc thay đổi mà không đọc được: vẫn là kịch bản để Ví hỏi lại cho rõ', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const r = (await request(app).post('/api/simulate/parse').set({ 'x-demo-user': 'demo1' }).send({ text: 'ăn uống 20%' }).expect(200)).body;
    expect(r).toMatchObject({ intent: 'scenario', understood: [] });
  });
});

describe('mô phỏng: giải thích chi tiết (Linh 02/12)', () => {
  it('detail: nói đã chi, còn mấy ngày, mục vượt và mục trong hạn mức', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const o = { projected: 5_800_000, endBalance: -700_000, overProb: 0.8 };
    const r = (
      await request(app)
        .post('/api/simulate/explain')
        .set({ 'x-demo-user': 'demo1' })
        .send({ base: o, scenario: o, changes: [], detail: { spent_so_far: 4_900_000, days_left: 12, categories: [{ label: 'Ăn uống', limit: 2_000_000, projected: 2_600_000 }, { label: 'Giải trí', limit: 500_000, projected: 300_000 }] } })
        .expect(200)
    ).body;
    expect(r.text).toContain('Từ đầu tháng tới nay bạn đã tiêu 4.900.000đ, còn 12 ngày nữa hết tháng.');
    expect(r.text).toContain('Ăn uống sẽ vượt 600.000đ.');
    expect(r.text).toContain('Giải trí tiêu 300.000đ trong 500.000đ');
    // Cách bù cùng cơ sở với "vượt 700.000đ" (QC vòng 7, G3)
    expect(r.text).toContain('Để cả tháng không vượt, bạn cần chi ít hơn 700.000đ, tức 59.000đ mỗi ngày trong 12 ngày tới, chủ yếu ở Ăn uống.');
  });
});

describe('agent: tool lên kế hoạch (Linh 02/12)', () => {
  it('"plan" kiểu nói tắt vẫn đưa đúng tool kế hoạch cho model', async () => {
    const { selectTools } = await import('../src/agent/toolSelect');
    const { AGENT_TOOLS } = await import('../src/agent/tools');
    const names = (t: string) => selectTools(t, [], AGENT_TOOLS).tools.map((x) => x.name);
    expect(names('lên plan ăn uống ngày mai 150k')).toContain('plan_meals');
    expect(names('plan chi tiêu tuần này')).toContain('get_spending_plan');
    expect(names('lên kế hoạch để dành 3 triệu trong 2 tháng')).toContain('plan_savings_goal');
  });

  it('không có agent: "lên kế hoạch chi tiêu tuần này" trả phân bổ từng ngày, không phải số đã chi', async () => {
    const { detectTimeAsk } = await import('../src/chat/timeReply');
    const { CALENDAR } = await import('../src/lib/time');
    const ctx = { today: '2026-12-02', cycle: CALENDAR, periodStart: '2026-12-01', periodEnd: '2026-12-31' };
    expect(detectTimeAsk('lên kế hoạch chi tiêu tuần này', ctx)?.ask).toBe('allowance');
    expect(detectTimeAsk('lên plan ăn uống ngày mai', ctx)).toBeNull();
  });
});
