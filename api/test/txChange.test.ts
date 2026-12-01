import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyTxEdits, txImpact, type ChatResponse, type DashboardResponse, type TxChangeActionResponse } from '@app/shared';
import { routeMessage } from '../src/agent/router';
import { runAgent } from '../src/agent/agent';
import { createApp } from '../src/app';
import { buildFinanceContext, type FinanceContext } from '../src/chat/context';
import { handleChat } from '../src/chat/orchestrator';
import { SessionStore } from '../src/chat/session';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { addDays } from '../src/lib/time';
import { sealProposal, planBudgetChange } from '../src/services/budgetChange';
import { isSpendStatement, openTx, parseTxEditCommand, planCapture, sealTx, stripCaptureCommand } from '../src/services/txChange';
import { scripted } from './support/scriptedLlm';

const H = { 'x-demo-user': 'demo1' };
const AGENT = { deadlineMs: 2000, maxSteps: 4 };

let repo: MemoryRepo;
let ctx: FinanceContext;
beforeEach(async () => {
  repo = new MemoryRepo();
  ctx = await buildFinanceContext(repo, 'u_demo1');
});

const food = () => ctx.categories.find((c) => c.key === 'food')!;
const count = async () => (await repo.listTransactions('u_demo1', ctx.periodStart, ctx.today)).length;

describe('nhận ra câu kể khoản chi (không phải câu hỏi)', () => {
  it.each([
    'Sáng nay cà phê 45k',
    'vừa đổ xăng 80k',
    'ăn phở hết 50k',
    'hôm qua đi chợ 200k',
    'Em vừa ăn phở 50k ạ',
    'trưa nay cơm tấm 35k, trà đá 5k',
    'tốn 120k tiền grab',
    'grab 32k và cơm tấm 40k',
    'ca phe 45k, tra sua 30k',
  ])('ghi: %s', (t) => {
    expect(isSpendStatement(t)).toBe(true);
    expect(routeMessage(t, [])).toBe('capture');
  });

  it.each([
    'Hôm nay ăn gì với 150k?',
    'hôm nay ăn gì 50k',
    'Mua sắm 200k?',
    'Ăn trưa 50k ăn gì?',
    'Nếu hôm nay mua giày 500k thì sao',
    'hôm nay mình muốn tiêu dưới 200k',
    'hôm nay còn 200k',
    'hôm qua mình vượt 200k à',
    'vừa ăn phở 50k có sao không',
    'Tháng này ăn uống còn bao nhiêu?',
    'hôm nay chi 300k được không',
    'vừa ăn phở 50k à',
    'ăn tối 150k',
    'tháng trước 3tr tháng này 4tr',
    'lương 15tr tiêu 10tr thì dư bao nhiêu',
  ])('không ghi: %s', (t) => {
    expect(isSpendStatement(t)).toBe(false);
  });

  it('bỏ phần lệnh khỏi mô tả', () => {
    expect(stripCaptureCommand('Thêm giúp mình khoản 45k ăn sáng nhé')).toBe('45k ăn sáng');
    expect(stripCaptureCommand('ghi lại: cà phê 45k, grab 30k')).toBe('cà phê 45k, grab 30k');
    expect(stripCaptureCommand('ghi 2 ly trà sữa mỗi ly 35k')).toBe('2 ly trà sữa mỗi ly 35k');
  });
});

describe('planCapture: soạn thẻ, chưa ghi gì', () => {
  it('một câu nhiều khoản → mỗi khoản một dòng, câu trả lời có số còn lại tính bằng code', async () => {
    const before = await count();
    const p = await planCapture(repo, 'u_demo1', ctx, 'sáng nay cà phê 45k, grab 30k');
    expect(p.proposal).toMatchObject({ kind: 'add', tx_id: null, after: null });
    expect(p.proposal!.items.map((i) => [i.amount, i.category, i.date])).toEqual([
      [45_000, 'food', ctx.today],
      [30_000, 'transport', ctx.today],
    ]);
    expect(p.reply).toContain('Mình tách được 2 khoản, tổng 75.000đ.');
    expect(p.reply).toContain('bấm Lưu');
    expect(await count()).toBe(before);
  });

  it('một khoản: nói rõ danh mục, ngày và phần còn lại sau khi lưu; báo trước nếu sẽ vượt', async () => {
    const p = await planCapture(repo, 'u_demo1', ctx, 'vừa ăn lẩu 390k');
    const item = p.proposal!.items[0]!;
    expect(item).toMatchObject({ amount: 390_000, category: 'food', description: 'Ăn lẩu' });
    const over = 390_000 - food().remaining!;
    expect(p.reply).toContain(`Lưu xong Ăn uống sẽ vượt ${over.toLocaleString('vi-VN')}đ`);
  });

  it('khoản thu không thành thẻ ghi chi, trả câu giải thích', async () => {
    const p = await planCapture(repo, 'u_demo1', ctx, 'hôm nay nhận lương 15tr');
    expect(p.proposal).toBeNull();
    expect(p.reply).toContain('tiền bạn nhận');
  });

  it('không có số tiền → gợi ý cách nhắn', async () => {
    const p = await planCapture(repo, 'u_demo1', ctx, 'thêm khoản chi');
    expect(p.proposal).toBeNull();
    expect(p.reply).toContain('cà phê 45k');
  });
});

describe('hàm dùng chung cho thẻ (shared)', () => {
  it('txImpact và applyTxEdits', async () => {
    const p = (await planCapture(repo, 'u_demo1', ctx, 'sáng nay cà phê 45k, grab 30k')).proposal!;
    const edited = applyTxEdits(p.items, [{ index: 0, category: 'entertainment' }, { index: 1, skip: true }], p.categories);
    expect(edited).toEqual([expect.objectContaining({ amount: 45_000, category: 'entertainment', label: 'Giải trí' })]);
    const [imp] = txImpact(p.categories, [], edited);
    const ent = ctx.categories.find((c) => c.key === 'entertainment')!;
    expect(imp).toMatchObject({ key: 'entertainment', spentAfter: ent.spent + 45_000, remainingAfter: ent.limit! - ent.spent - 45_000 });
    // danh mục lạ giữ nguyên dòng cũ
    expect(applyTxEdits(p.items, [{ index: 0, category: 'custom_khong_co' }], p.categories)[0]!.category).toBe('food');
  });
});

describe('đọc lệnh sửa / xoá', () => {
  it.each([
    ['Xoá khoản vừa rồi', { action: 'delete', target: { latest: true } }],
    ['xoá giúp mình khoản 50k hôm qua', { action: 'delete', target: { latest: false, amount: 50_000 } }],
    ['Sửa khoản vừa rồi thành 40k', { action: 'edit', target: { latest: true }, newAmount: 40_000 }],
    ['sửa khoản vừa rồi 40k', { action: 'edit', target: { latest: true }, newAmount: 40_000 }],
    ['đổi khoản grab sang ăn uống', { action: 'edit', target: { latest: false, keyword: 'grab' }, newCategory: 'food' }],
    ['sửa khoản cà phê hôm qua thành 40k', { action: 'edit', target: { latest: false, keyword: 'ca phe' }, newAmount: 40_000 }],
    ['sửa khoản sáng nay thành 40k', { action: 'edit', target: { latest: false }, newAmount: 40_000 }],
    ['huỷ giao dịch lúc nãy', { action: 'delete', target: { latest: true } }],
  ])('%s', (text, want) => {
    const r = parseTxEditCommand(text, ctx);
    expect(r.ok).toBe(true);
    expect(r.ok && r.cmd).toMatchObject(want);
  });

  it('ngày "hôm qua" thành bộ lọc ngày', () => {
    const r = parseTxEditCommand('xoá giúp mình khoản 50k hôm qua', ctx);
    expect(r.ok && r.cmd.target.date).toBe(addDays(ctx.today, -1));
  });

  it('không rõ sửa gì → gợi ý cách nói', () => {
    const r = parseTxEditCommand('sửa khoản vừa rồi', ctx);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reply).toContain('xoá khoản vừa rồi');
  });
});

describe('mã đề xuất thẻ khoản chi', () => {
  it('đúng user, trước hạn, không lẫn với mã đổi ngân sách', async () => {
    const p = sealTx('k1', 'u_demo1', (await planCapture(repo, 'u_demo1', ctx, 'cà phê 45k sáng nay')).proposal!);
    expect(p.id.startsWith('tx.')).toBe(true);
    expect(openTx('k1', 'u_demo1', p.id)).toMatchObject({ kind: 'add', txId: null, items: [[45_000, 'food', ctx.today, 'Cà phê', null]] });
    expect(openTx('k1', 'u_demo2', p.id)).toBeNull();
    expect(openTx('k2', 'u_demo1', p.id)).toBeNull();
    expect(openTx('k1', 'u_demo1', p.id, Date.parse(p.expires_at) + 1000)).toBeNull();
    // sửa nội dung (số tiền) mà giữ chữ ký cũ → null
    const [, body, sig] = p.id.split('.');
    const forged = JSON.parse(Buffer.from(body!, 'base64url').toString());
    forged.i[0][0] = 1;
    expect(openTx('k1', 'u_demo1', `tx.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${sig}`)).toBeNull();
    // mã đổi ngân sách không mở được như thẻ khoản chi
    const b = sealProposal('k1', 'u_demo1', planBudgetChange(ctx, [{ category: 'food', new_limit: 3_000_000 }]));
    expect(openTx('k1', 'u_demo1', b.id)).toBeNull();
  });
});

describe('chat: kể khoản chi → thẻ → "đồng ý" mới ghi', () => {
  const deps = () => ({ repo, llm: scripted([]).llm, sessions: new SessionStore() });

  it('ghi đúng một lần; trả lời đồng ý lần hai không ghi thêm', async () => {
    const d = deps();
    const before = await count();
    const r = await handleChat(d, 'u_demo1', 's1', 'sáng nay cà phê 45k, grab 30k');
    expect(r.tx_change?.kind).toBe('add');
    expect(await count()).toBe(before);
    const yes = await handleChat(d, 'u_demo1', 's1', 'đồng ý', undefined, { pendingProposalId: r.tx_change!.id });
    expect(yes.tx_change_result).toMatchObject({ status: 'applied' });
    expect(yes.reply).toContain('Đã lưu 2 khoản, tổng 75.000đ.');
    expect(await count()).toBe(before + 2);
    const again = await handleChat(d, 'u_demo1', 's1', 'ok', undefined, { pendingProposalId: r.tx_change!.id });
    expect(again.tx_change_result?.status).toBe('expired');
    expect(again.reply).toContain('đã được lưu rồi');
    expect(await count()).toBe(before + 2);
  });

  it('"thôi" → huỷ, không ghi', async () => {
    const d = deps();
    const before = await count();
    const r = await handleChat(d, 'u_demo1', 's1', 'vừa mua áo 300k');
    const no = await handleChat(d, 'u_demo1', 's1', 'thôi', undefined, { pendingProposalId: r.tx_change!.id });
    expect(no.tx_change_result?.status).toBe('cancelled');
    expect(await count()).toBe(before);
  });

  it('sửa và xoá "khoản vừa rồi" nhắm đúng khoản vừa ghi', async () => {
    const d = deps();
    const r = await handleChat(d, 'u_demo1', 's1', 'vừa uống trà sữa 55k');
    await handleChat(d, 'u_demo1', 's1', 'ok', undefined, { pendingProposalId: r.tx_change!.id });

    const edit = await handleChat(d, 'u_demo1', 's1', 'Sửa khoản vừa rồi thành 45k');
    expect(edit.tx_change).toMatchObject({ kind: 'edit', items: [{ amount: 55_000, description: 'Uống trà sữa' }], after: { amount: 45_000 } });
    expect(edit.reply).toContain('55.000đ → 45.000đ');
    await handleChat(d, 'u_demo1', 's1', 'đồng ý', undefined, { pendingProposalId: edit.tx_change!.id });
    const list = await repo.listTransactions('u_demo1', ctx.periodStart, ctx.today);
    expect(list.find((t) => t.id === edit.tx_change!.tx_id)!.amount).toBe(45_000);

    const del = await handleChat(d, 'u_demo1', 's1', 'xoá khoản vừa rồi');
    expect(del.tx_change).toMatchObject({ kind: 'delete', tx_id: edit.tx_change!.tx_id, items: [{ amount: 45_000 }] });
    const done = await handleChat(d, 'u_demo1', 's1', 'ừ', undefined, { pendingProposalId: del.tx_change!.id });
    expect(done.tx_change_result?.status).toBe('applied');
    expect(await repo.getTransaction('u_demo1', edit.tx_change!.tx_id!)).toBeNull();
    // xác nhận lại thẻ xoá cũ → khoản đã không còn
    const again = await handleChat(d, 'u_demo1', 's1', 'ok', undefined, { pendingProposalId: del.tx_change!.id });
    expect(again.reply).toContain('vừa được sửa hoặc xoá ở nơi khác');
  });

  it('khoản đã đổi ở nơi khác sau khi đề xuất → không ghi đè', async () => {
    const d = deps();
    const r = await handleChat(d, 'u_demo1', 's1', 'vừa uống trà sữa 55k');
    await handleChat(d, 'u_demo1', 's1', 'ok', undefined, { pendingProposalId: r.tx_change!.id });
    const edit = await handleChat(d, 'u_demo1', 's1', 'Sửa khoản vừa rồi thành 45k');
    await repo.updateTransaction('u_demo1', edit.tx_change!.tx_id!, { amount: 60_000 });
    const yes = await handleChat(d, 'u_demo1', 's1', 'ok', undefined, { pendingProposalId: edit.tx_change!.id });
    expect(yes.tx_change_result?.status).toBe('expired');
    expect((await repo.getTransaction('u_demo1', edit.tx_change!.tx_id!))!.amount).toBe(60_000);
  });
});

describe('API: thẻ khoản chi', () => {
  let app: ReturnType<typeof createApp>['app'];
  beforeEach(() => {
    app = createApp({ cfg: loadConfig(), repo }).app;
  });
  const chat = async (message: string, pending_proposal_id?: string) =>
    (await request(app).post('/api/chat').set(H).send({ message, session_id: 's1', pending_proposal_id }).expect(200)).body as ChatResponse;
  const foodSpent = async () => ((await request(app).get('/api/dashboard').set(H).expect(200)).body as DashboardResponse).categories.find((c) => c.key === 'food')!.spent;

  it('Lưu kèm đổi danh mục / bỏ dòng; bấm lần hai → 409; cảnh báo vượt trả kèm', async () => {
    const spent = await foodSpent();
    const r = await chat('vừa ăn lẩu 390k, mua kem 20k');
    expect(r.tx_change!.items).toHaveLength(2);
    const ok = (
      await request(app)
        .post('/api/chat/tx-change/confirm')
        .set(H)
        .send({ session_id: 's1', proposal_id: r.tx_change!.id, edits: [{ index: 1, skip: true }] })
        .expect(200)
    ).body as TxChangeActionResponse;
    expect(ok.status).toBe('applied');
    expect(ok.transaction_ids).toHaveLength(1);
    expect(ok.alerts).toEqual([expect.objectContaining({ category: 'food', level: 'over' })]);
    expect(ok.reply).toContain('Ăn uống đã vượt');
    expect(ok.reply).toContain('bù');
    expect(await foodSpent()).toBe(spent + 390_000);
    await request(app).post('/api/chat/tx-change/confirm').set(H).send({ session_id: 's1', proposal_id: r.tx_change!.id }).expect(409);
    expect(await foodSpent()).toBe(spent + 390_000);
  });

  it('bỏ hết dòng → 400, không ghi; mã hỏng → 410; mã của user khác → 410', async () => {
    const before = await count();
    const r = await chat('sáng nay cà phê 45k');
    await request(app)
      .post('/api/chat/tx-change/confirm')
      .set(H)
      .send({ session_id: 's1', proposal_id: r.tx_change!.id, edits: [{ index: 0, skip: true }] })
      .expect(400);
    await request(app).post('/api/chat/tx-change/confirm').set(H).send({ session_id: 's1', proposal_id: 'tx.abc.def' }).expect(410);
    await request(app).post('/api/chat/tx-change/confirm').set({ 'x-demo-user': 'demo2' }).send({ session_id: 's1', proposal_id: r.tx_change!.id }).expect(410);
    expect(await count()).toBe(before);
    // vẫn lưu được sau các lần bị từ chối
    await request(app).post('/api/chat/tx-change/confirm').set(H).send({ session_id: 's1', proposal_id: r.tx_change!.id }).expect(200);
    expect(await count()).toBe(before + 1);
  });

  it('Huỷ → không ghi', async () => {
    const before = await count();
    const r = await chat('vừa đổ xăng 80k');
    const c = (await request(app).post('/api/chat/tx-change/cancel').set(H).send({ session_id: 's1', proposal_id: r.tx_change!.id }).expect(200)).body as TxChangeActionResponse;
    expect(c.status).toBe('cancelled');
    expect(await count()).toBe(before);
  });
});

describe('agent: tool propose_*', () => {
  it('propose_transactions đọc số tiền từ câu gốc, không từ model', async () => {
    const { llm } = scripted([{ calls: [{ name: 'propose_transactions', arguments: {} }] }]);
    const a = await runAgent(llm, { repo, userId: 'u_demo1', ctx }, 'nãy đổ xăng 80k với gửi xe 5k', [], AGENT);
    expect(a.toolsUsed).toEqual(['propose_transactions']);
    expect(a.txChange!.items.map((i) => [i.amount, i.category])).toEqual([
      [80_000, 'transport'],
      [5_000, 'transport'],
    ]);
  });

  it('propose_transaction_edit: số tiền model tự đặt bị từ chối; số đúng câu người dùng thì soạn thẻ', async () => {
    await repo.addTransaction({ userId: 'u_demo1', amount: 55_000, category: 'food', merchant: null, date: ctx.today, description: 'Trà sữa', isIncome: false });
    const { llm, requests } = scripted([
      { calls: [{ name: 'propose_transaction_edit', arguments: { action: 'edit', latest: true, new_amount: 99_000 } }] },
      { calls: [{ name: 'propose_transaction_edit', arguments: { action: 'edit', latest: true, new_amount: 40_000 } }] },
    ]);
    const a = await runAgent(llm, { repo, userId: 'u_demo1', ctx }, 'khoản trà sữa ban nãy sửa giúp thành 40k', [], AGENT);
    expect(JSON.stringify(requests[1]!.messages)).toContain('Số tiền phải đúng như người dùng nói');
    expect(a.txChange).toMatchObject({ kind: 'edit', items: [{ amount: 55_000 }], after: { amount: 40_000 } });
  });
});
