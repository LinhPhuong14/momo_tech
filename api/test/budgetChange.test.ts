import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BudgetChangeProposal, ChatResponse, DashboardResponse } from '@app/shared';
import { routeMessage } from '../src/agent/router';
import { createApp } from '../src/app';
import { buildFinanceContext, type FinanceContext } from '../src/chat/context';
import { handleChat } from '../src/chat/orchestrator';
import { SessionStore } from '../src/chat/session';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { BudgetChangeError, confirmationOf, openProposal, parseBudgetCommand, planBudgetChange, sealProposal } from '../src/services/budgetChange';
import { scripted } from './support/scriptedLlm';

const H = { 'x-demo-user': 'demo1' };
const AGENT = { deadlineMs: 2000, maxSteps: 4 };

let ctx: FinanceContext;
beforeEach(async () => {
  ctx = await buildFinanceContext(new MemoryRepo(), 'u_demo1');
});

const cat = (key: string) => ctx.categories.find((c) => c.key === key)!;

describe('đọc lệnh đổi ngân sách (tất định, không cần LLM)', () => {
  it.each([
    ['Đặt lại ngân sách ăn uống thành 5 triệu', [{ category: 'food', new_limit: 5_000_000 }]],
    ['đặt ngân sách đi lại 1 triệu', [{ category: 'transport', new_limit: 1_000_000 }]],
    ['Tăng ngân sách giải trí thêm 200k', [{ category: 'entertainment', change: 200_000 }]],
    ['tăng ngân sách ăn uống lên 3tr', [{ category: 'food', new_limit: 3_000_000 }]],
    ['Giảm hạn mức mua sắm còn 1tr', [{ category: 'shopping', new_limit: 1_000_000 }]],
    ['giam ngan sach mua sam 300k', [{ category: 'shopping', change: -300_000 }]],
    ['Hãy nâng ngân sách cho mục ăn uống lên khoảng 3 triệu nhé', [{ category: 'food', new_limit: 3_000_000 }]],
    ['Chuyển giúp mình 200k từ mua sắm sang ăn uống', [{ category: 'shopping', change: -200_000 }, { category: 'food', change: 200_000 }]],
  ])('%s', (text, changes) => {
    expect(parseBudgetCommand(text, ctx)).toEqual({ ok: true, changes });
  });

  it.each([
    'Nếu tăng ngân sách ăn uống lên 3 triệu thì sao?',
    'Tăng ngân sách ăn uống giúp mình',
    'Đặt ngân sách tháng sau cho ăn uống 3 triệu',
    'Đổi tổng ngân sách thành 8 triệu',
    'Chuyển khoản 500k cho mẹ',
    'Đổi ngân sách ăn uống 3tr và mua sắm 1tr',
    'Tăng ngân sách ăn uống với giải trí mỗi cái 200k',
  ])('không tự đọc (để agent hoặc gợi ý cách nói): %s', (text) => {
    expect(parseBudgetCommand(text, ctx).ok).toBe(false);
  });

  it('router: lệnh đổi ngân sách tách khỏi thao tác ghi khác; xin gợi ý không bị bắt nhầm', () => {
    expect(routeMessage('Tăng ngân sách giải trí thêm 200k', [])).toBe('budget_change');
    expect(routeMessage('Chuyển 200k từ giải trí sang ăn uống giúp mình', [])).toBe('budget_change');
    expect(routeMessage('Thêm giao dịch 50k ăn sáng giúp mình', [])).toBe('capture');
    expect(routeMessage('Thêm 200k vào ngân sách ăn uống', [])).toBe('budget_change');
    expect(routeMessage('Đặt đồ ăn trong ngân sách 150k', [])).not.toBe('budget_change');
    expect(routeMessage('Giả sử ngân sách ăn uống là 3 triệu thì sao?', [])).toBe('tools');
  });
});

describe('planBudgetChange: số do code tính', () => {
  it('một danh mục: còn lại, mỗi ngày, tổng ngân sách', () => {
    const food = cat('food');
    const p = planBudgetChange(ctx, [{ category: 'Ăn uống', new_limit: 3_000_000 }]);
    const i = p.items[0]!;
    expect(i).toMatchObject({ key: 'food', current: food.limit, proposed: 3_000_000, spent: food.spent, remaining_after: 3_000_000 - food.spent });
    expect(i.per_day_after).toBe(Math.floor((3_000_000 - food.spent) / ctx.daysLeft / 1000) * 1000);
    expect(p.total_current).toBe(ctx.totalLimit);
    expect(p.total_proposed).toBe(ctx.totalLimit + 3_000_000 - food.limit!);
    expect(p.transfer).toBe(false);
    expect(p.month).toBe(ctx.month);
    expect(Date.parse(p.expires_at)).toBeGreaterThan(Date.now());
  });

  it('chuyển giữa hai danh mục: tổng không đổi, đánh dấu transfer', () => {
    const p = planBudgetChange(ctx, [
      { category: 'shopping', change: -200_000 },
      { category: 'food', change: 200_000 },
    ]);
    expect(p.transfer).toBe(true);
    expect(p.total_proposed).toBe(p.total_current);
    expect(p.items.map((i) => i.proposed)).toEqual([cat('shopping').limit! - 200_000, cat('food').limit! + 200_000]);
  });

  it.each([
    [[{ category: 'shopping', change: -100_000_000 }], /không giảm thêm/],
    [[{ category: 'food', new_limit: 0 }], /lớn hơn 0/],
    [[{ category: 'du lịch', new_limit: 1_000_000 }], /Không có mục chi/],
    [[{ category: 'food', new_limit: 1_000_000, change: 100_000 }], /đúng một/],
    [[{ category: 'food' }], /đúng một/],
    [[{ category: 'food', change: 100_000 }, { category: 'Ăn uống', change: 50_000 }], /hai lần/],
  ])('từ chối thay đổi không hợp lệ %#', (changes, msg) => {
    expect(() => planBudgetChange(ctx, changes)).toThrowError(BudgetChangeError);
    expect(() => planBudgetChange(ctx, changes)).toThrowError(msg);
  });

  it('hạn mức không đổi → báo đã đúng rồi', () => {
    expect(() => planBudgetChange(ctx, [{ category: 'food', new_limit: cat('food').limit! }])).toThrowError(/đã là/);
  });
});

describe('mã đề xuất ký HMAC', () => {
  it('mở được đúng user, trước hạn; sai user hoặc quá hạn → null', () => {
    const p = sealProposal('k1', 'u_demo1', planBudgetChange(ctx, [{ category: 'food', new_limit: 3_000_000 }]));
    expect(openProposal('k1', 'u_demo1', p.id)).toEqual({ month: ctx.month, items: [{ key: 'food', current: cat('food').limit, proposed: 3_000_000 }] });
    expect(openProposal('k1', 'u_demo2', p.id)).toBeNull();
    expect(openProposal('k2', 'u_demo1', p.id)).toBeNull();
    expect(openProposal('k1', 'u_demo1', p.id, Date.parse(p.expires_at) + 1000)).toBeNull();
    expect(openProposal('k1', 'u_demo1', 'abc')).toBeNull();
  });
});

describe('trả lời xác nhận bằng lời', () => {
  it.each(['đồng ý', 'Ok', 'ok đổi đi', 'Xác nhận nhé!', 'ừ', 'có', 'chốt luôn', 'đúng rồi'])('yes: %s', (t) => {
    expect(confirmationOf(t)).toBe('yes');
  });
  it.each(['thôi', 'Huỷ', 'không đổi nữa', 'thôi khỏi', 'để sau nhé'])('no: %s', (t) => {
    expect(confirmationOf(t)).toBe('no');
  });
  it.each(['ok nhưng tăng thêm 100k nữa', 'ăn uống còn bao nhiêu?', 'dừng'])('không phải trả lời xác nhận: %s', (t) => {
    expect(confirmationOf(t)).toBeNull();
  });
});

describe('API: xem trước → xác nhận mới ghi', () => {
  let repo: MemoryRepo;
  let app: ReturnType<typeof createApp>['app'];
  beforeEach(() => {
    repo = new MemoryRepo();
    app = createApp({ cfg: loadConfig(), repo }).app;
  });

  const chat = async (message: string, pending_proposal_id?: string) =>
    (await request(app).post('/api/chat').set(H).send({ message, session_id: 's1', pending_proposal_id }).expect(200)).body as ChatResponse;
  const foodLimit = async () =>
    ((await request(app).get('/api/dashboard').set(H).expect(200)).body as DashboardResponse).categories.find((c) => c.key === 'food')!.limit;

  it('lệnh đổi → bảng xem trước, chưa ghi; bấm Xác nhận → ghi; bấm lần hai không ghi lại (409)', async () => {
    const before = await foodLimit();
    const r = await chat('Đặt lại ngân sách ăn uống thành 3 triệu');
    expect(r.budget_change?.items).toEqual([expect.objectContaining({ key: 'food', current: before, proposed: 3_000_000 })]);
    expect(r.reply).toContain('3.000.000đ');
    expect(await foodLimit()).toBe(before);

    const body = { session_id: 's1', proposal_id: r.budget_change!.id };
    const ok = await request(app).post('/api/chat/budget-change/confirm').set(H).send(body).expect(200);
    expect(ok.body).toMatchObject({ status: 'applied', proposal_id: r.budget_change!.id });
    expect(ok.body.reply).toContain('3.000.000đ');
    expect(await foodLimit()).toBe(3_000_000);

    const again = await request(app).post('/api/chat/budget-change/confirm').set(H).send(body).expect(409);
    expect(again.body.error.code).toBe('stale_proposal');
    expect(await foodLimit()).toBe(3_000_000);
  });

  it('bấm Huỷ → không đổi gì', async () => {
    const before = await foodLimit();
    const r = await chat('Tăng ngân sách ăn uống thêm 500k');
    await request(app).post('/api/chat/budget-change/cancel').set(H).send({ session_id: 's1', proposal_id: r.budget_change!.id }).expect(200);
    expect(await foodLimit()).toBe(before);
  });

  it('trả lời "đồng ý" ngay sau đề xuất → áp dụng; "thôi" → huỷ', async () => {
    const r = await chat('Tăng ngân sách ăn uống thêm 500k');
    const before = r.budget_change!.items[0]!.current!;
    const yes = await chat('đồng ý', r.budget_change!.id);
    expect(yes.budget_change_result).toEqual({ proposal_id: r.budget_change!.id, status: 'applied' });
    expect(await foodLimit()).toBe(before + 500_000);

    const r2 = await chat('Giảm ngân sách ăn uống 100k');
    const no = await chat('thôi', r2.budget_change!.id);
    expect(no.budget_change_result).toEqual({ proposal_id: r2.budget_change!.id, status: 'cancelled' });
    expect(await foodLimit()).toBe(before + 500_000);
  });

  it('"ok" không kèm đề xuất đang mở (đã hỏi câu khác) → không áp dụng; nút trên thẻ vẫn dùng được', async () => {
    const before = await foodLimit();
    const r = await chat('Đặt ngân sách ăn uống 3 triệu');
    await chat('Ăn uống còn bao nhiêu?');
    const ok = await chat('ok');
    expect(ok.budget_change_result ?? null).toBeNull();
    expect(await foodLimit()).toBe(before);
    await request(app).post('/api/chat/budget-change/confirm').set(H).send({ session_id: 's1', proposal_id: r.budget_change!.id }).expect(200);
    expect(await foodLimit()).toBe(3_000_000);
  });

  it('hạn mức bị sửa ở nơi khác sau khi đề xuất → 409, không ghi đè', async () => {
    const r = await chat('Đặt ngân sách ăn uống 3 triệu');
    await request(app).post('/api/budget').set(H).send({ month: r.budget_change!.month, items: [{ key: 'food', limit: 2_500_000, priority: 2 }] }).expect(200);
    const res = await request(app).post('/api/chat/budget-change/confirm').set(H).send({ session_id: 's1', proposal_id: r.budget_change!.id }).expect(409);
    expect(res.body.error.code).toBe('stale_proposal');
    expect(await foodLimit()).toBe(2_500_000);
  });

  it('người dùng khác không xác nhận được đề xuất của mình', async () => {
    const before = await foodLimit();
    const r = await chat('Đặt ngân sách ăn uống 3 triệu');
    await request(app)
      .post('/api/chat/budget-change/confirm')
      .set({ 'x-demo-user': 'demo2' })
      .send({ session_id: 's1', proposal_id: r.budget_change!.id })
      .expect(410);
    expect(await foodLimit()).toBe(before);
  });

  it('mã đề xuất sai chữ ký hoặc bị sửa → 410, không ghi', async () => {
    const before = await foodLimit();
    const r = await chat('Đặt ngân sách ăn uống 3 triệu');
    const [body, sig] = r.budget_change!.id.split('.');
    const payload = JSON.parse(Buffer.from(body!, 'base64url').toString());
    const forged = Buffer.from(JSON.stringify({ ...payload, c: [['food', before, 9_000_000]] })).toString('base64url');
    for (const proposal_id of [`${forged}.${sig}`, `${body}.x${sig!.slice(1)}`]) {
      const res = await request(app).post('/api/chat/budget-change/confirm').set(H).send({ session_id: 's1', proposal_id }).expect(410);
      expect(res.body.error.code).toBe('proposal_expired');
    }
    expect(await foodLimit()).toBe(before);
  });

  it('serverless: instance khác (phiên trong RAM trống) vẫn xác nhận được', async () => {
    const r = await chat('Đặt ngân sách ăn uống 3 triệu');
    const other = createApp({ cfg: loadConfig(), repo }).app;
    await request(other).post('/api/chat/budget-change/confirm').set(H).send({ session_id: 's1', proposal_id: r.budget_change!.id }).expect(200);
    expect(await foodLimit()).toBe(3_000_000);

    const r2 = await chat('Tăng ngân sách ăn uống thêm 100k');
    const yes = (await request(other).post('/api/chat').set(H).send({ message: 'ok', session_id: 's9', pending_proposal_id: r2.budget_change!.id }).expect(200)).body as ChatResponse;
    expect(yes.budget_change_result?.status).toBe('applied');
    expect(await foodLimit()).toBe(3_100_000);
  });

  it('chuyển giữa hai danh mục → ghi vào lịch sử tái phân bổ', async () => {
    const r = await chat('Chuyển 200k từ mua sắm sang ăn uống');
    expect(r.budget_change?.transfer).toBe(true);
    await request(app).post('/api/chat/budget-change/confirm').set(H).send({ session_id: 's1', proposal_id: r.budget_change!.id }).expect(200);
    const rows = await repo.listReallocations('u_demo1', 1);
    expect(rows[0]).toMatchObject({ fromCategory: 'shopping', toCategory: 'food', amount: 200_000 });
  });

  it('lệnh chưa rõ (không có agent) → gợi ý cách nói, không có bảng', async () => {
    const r = await chat('Tăng ngân sách ăn uống giúp mình');
    expect(r.budget_change ?? null).toBeNull();
    expect(r.reply).toContain('Đặt ngân sách ăn uống 3 triệu');
  });
});

describe('agent: propose_budget_change chỉ soạn, không ghi', () => {
  it('tool trả bảng xem trước do code tính; xác nhận mới ghi', async () => {
    const repo = new MemoryRepo();
    const sessions = new SessionStore();
    const before = (await repo.listBudgets('u_demo1', ctx.month)).find((b) => b.key === 'entertainment')!.limit!;
    const { llm } = scripted([{ calls: [{ name: 'propose_budget_change', arguments: { changes: [{ category: 'Giải trí', change: 150_000 }] } }] }]);
    const r = await handleChat({ repo, llm, sessions, agent: AGENT }, 'u_demo1', 's1', 'Cho giải trí rộng thêm 150k được không');
    const p = r.budget_change as BudgetChangeProposal;
    expect(p.items[0]).toMatchObject({ key: 'entertainment', current: before, proposed: before + 150_000 });
    expect((await repo.listBudgets('u_demo1', ctx.month)).find((b) => b.key === 'entertainment')!.limit).toBe(before);

    const yes = await handleChat({ repo, llm, sessions, agent: AGENT }, 'u_demo1', 's1', 'ok luôn', undefined, { pendingProposalId: p.id });
    expect(yes.budget_change_result?.status).toBe('applied');
    expect((await repo.listBudgets('u_demo1', ctx.month)).find((b) => b.key === 'entertainment')!.limit).toBe(before + 150_000);
  });

  it('tham số sai → lỗi trả lại model để sửa, không có bảng', async () => {
    const repo = new MemoryRepo();
    const { llm, requests } = scripted([
      { calls: [{ name: 'propose_budget_change', arguments: { changes: [{ category: 'food', new_limit: 0 }] } }] },
      { calls: [{ name: 'propose_budget_change', arguments: { changes: [{ category: 'food', new_limit: 2_500_000 }] } }] },
    ]);
    const r = await handleChat({ repo, llm, sessions: new SessionStore(), agent: AGENT }, 'u_demo1', 's1', 'Cho ăn uống mức khác đi, tầm 2tr5');
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1]!.messages)).toContain('error');
    expect(r.budget_change?.items[0]?.proposed).toBe(2_500_000);
  });

  it('agent lỗi với lệnh đổi ngân sách → gợi ý cách nói thay vì trả lời lạc đề', async () => {
    const { llm } = scripted([new Error('provider down')]);
    const r = await handleChat({ repo: new MemoryRepo(), llm, sessions: new SessionStore(), agent: AGENT }, 'u_demo1', 's1', 'Tăng ngân sách ăn uống với giải trí mỗi cái 200k');
    expect(r.budget_change ?? null).toBeNull();
    expect(r.reply).toContain('xác nhận rồi mới áp dụng');
  });
});

describe('[R4-279/281] chuyển hạn mức qua chat dùng cùng quy tắc nguồn với /reallocation/apply (QC vòng 4)', () => {
  it('chuyển quá phần dư: báo số tối đa và danh mục khác còn dư, không tạo đề xuất', () => {
    const shop = cat('shopping');
    const free = shop.limit! - shop.spent;
    let msg = '';
    try {
      planBudgetChange(ctx, [{ category: 'shopping', change: -1_000_000 }, { category: 'food', change: 1_000_000 }]);
    } catch (e) {
      expect(e).toBeInstanceOf(BudgetChangeError);
      msg = (e as Error).message;
    }
    expect(msg).toContain(`chỉ còn dư ${free.toLocaleString('vi-VN')}đ`);
    expect(msg).toContain('vượt');
    expect(msg).toContain('tối đa');
    expect(msg).toMatch(/Mục chi còn dư: /);
    expect(msg).not.toContain('Hóa đơn');
  });

  it('biên: chuyển đúng bằng phần dư được, hơn 1.000đ thì bị chặn; không lấy từ Hóa đơn', () => {
    const shop = cat('shopping');
    const free = shop.limit! - shop.spent;
    expect(planBudgetChange(ctx, [{ category: 'shopping', change: -free }, { category: 'food', change: free }]).transfer).toBe(true);
    expect(() => planBudgetChange(ctx, [{ category: 'shopping', change: -(free + 1000) }, { category: 'food', change: free + 1000 }])).toThrow(BudgetChangeError);
    expect(() => planBudgetChange(ctx, [{ category: 'bills', change: -10_000 }, { category: 'food', change: 10_000 }])).toThrow(/hóa đơn cố định/);
  });

  it('qua chat: "Chuyển 1 triệu từ mua sắm sang ăn uống" không có bảng xác nhận', async () => {
    const app = createApp({ cfg: loadConfig() }).app;
    const r = (await request(app).post('/api/chat').set(H).send({ message: 'Chuyển 1 triệu từ mua sắm sang ăn uống', session_id: 'r4' }).expect(200)).body as ChatResponse;
    expect(r.budget_change ?? null).toBeNull();
    expect(r.reply).toContain('Mua sắm chỉ còn dư');
  });
});

describe('[R4-290] "bù X cho Y" không tự tăng tổng ngân sách (QC vòng 4)', () => {
  it('thiếu nguồn: hỏi lại, kèm danh mục còn dư, không có bảng xác nhận', async () => {
    const r = parseBudgetCommand('Bù 150k cho ăn uống', ctx);
    expect(r.ok).toBe(false);
    const reply = (r as { reply?: string }).reply!;
    expect(reply).toContain('lấy 150.000đ từ mục chi nào');
    expect(reply).toMatch(/Còn dư: /);
    expect(reply).not.toContain('Hóa đơn');
    const app = createApp({ cfg: loadConfig() }).app;
    const chat = (await request(app).post('/api/chat').set(H).send({ message: 'Bù 150k cho ăn uống', session_id: 'bu' }).expect(200)).body as ChatResponse;
    expect(chat.budget_change ?? null).toBeNull();
    expect(chat.reply).toContain('từ mục chi nào');
  });
  it('có nguồn: thành chuyển hạn mức, tổng giữ nguyên', () => {
    expect(parseBudgetCommand('bù 100k cho ăn uống từ giải trí', ctx)).toEqual({
      ok: true,
      changes: [{ category: 'entertainment', change: -100_000 }, { category: 'food', change: 100_000 }],
    });
  });
});
