import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatResponse, TxChangeActionResponse, TxChangeUndoResponse } from '@app/shared';
import { createApp } from '../src/app';
import { buildFinanceContext, type FinanceContext } from '../src/chat/context';
import { handleChat, undoTxChange } from '../src/chat/orchestrator';
import { SessionStore } from '../src/chat/session';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { openTxUndo, sealTxUndo, TX_UNDO_TTL_MS } from '../src/services/txChange';
import { scripted } from './support/scriptedLlm';

const H = { 'x-demo-user': 'demo1' };
const U = 'u_demo1';

let repo: MemoryRepo;
let ctx: FinanceContext;
beforeEach(async () => {
  repo = new MemoryRepo();
  ctx = await buildFinanceContext(repo, U);
});
const list = () => repo.listTransactions(U, ctx.periodStart, ctx.today);

describe('mã hoàn tác', () => {
  const undo = { kind: 'add' as const, rows: [['t1', 45_000, 'food', '2026-11-27', 'Cà phê', null] as [string, number, 'food', string, string, null]], before: null };

  it('chỉ mở được với đúng user, trong 30 phút, không sửa được nội dung', () => {
    const now = Date.now();
    const id = sealTxUndo('k', U, undo, now);
    expect(id.startsWith('txu.')).toBe(true);
    expect(openTxUndo('k', U, id, now)).toMatchObject({ kind: 'add', rows: undo.rows });
    expect(openTxUndo('k', 'u_demo2', id, now)).toBeNull();
    expect(openTxUndo('khac', U, id, now)).toBeNull();
    expect(openTxUndo('k', U, id, now + TX_UNDO_TTL_MS + 1000)).toBeNull();
    const [body, sig] = id.slice(4).split('.');
    const forged = Buffer.from(Buffer.from(body!, 'base64url').toString().replace('45000', '1')).toString('base64url');
    expect(openTxUndo('k', U, `txu.${forged}.${sig}`, now)).toBeNull();
  });
});

describe('hoàn tác từ thẻ chat', () => {
  const deps = () => ({ repo, llm: scripted([]).llm, sessions: new SessionStore() });

  it('ghi mới → hoàn tác bỏ đúng các khoản vừa ghi, một lần', async () => {
    const d = deps();
    const before = (await list()).length;
    const r = await handleChat(d, U, 's1', 'sáng nay cà phê 45k, grab 30k');
    const yes = await handleChat(d, U, 's1', 'đồng ý', undefined, { pendingProposalId: r.tx_change!.id });
    const undoId = yes.tx_change_result!.undo_id!;
    expect(undoId).toMatch(/^txu\./);
    expect((await list()).length).toBe(before + 2);

    const u = await undoTxChange(d, U, undoId);
    expect(u).toMatchObject({ status: 'undone', reason: null });
    expect(u.reply).toContain('Đã hoàn tác, bỏ 2 khoản vừa lưu (tổng 75.000đ).');
    expect((await list()).length).toBe(before);

    const again = await undoTxChange(d, U, undoId);
    expect(again).toMatchObject({ status: 'failed', reason: 'stale' });
    expect(again.reply).toContain('đã được hoàn tác rồi');
  });

  it('khoản vừa ghi đã sửa ở màn Lịch sử → không xoá gì; sửa về như cũ thì hoàn tác được', async () => {
    const d = deps();
    const r = await handleChat(d, U, 's1', 'vừa uống trà sữa 55k');
    const yes = await handleChat(d, U, 's1', 'ok', undefined, { pendingProposalId: r.tx_change!.id });
    const id = (await list()).find((t) => t.amount === 55_000 && t.description === 'Uống trà sữa')!.id;
    await repo.updateTransaction(U, id, { amount: 60_000 });
    const u = await undoTxChange(d, U, yes.tx_change_result!.undo_id!);
    expect(u).toMatchObject({ status: 'failed', reason: 'stale' });
    expect(u.reply).toContain('sửa hoặc xoá ở nơi khác');
    expect(await repo.getTransaction(U, id)).not.toBeNull();
    // khoá được nhả: sửa về số cũ rồi bấm lại thì hoàn tác được
    await repo.updateTransaction(U, id, { amount: 55_000 });
    expect((await undoTxChange(d, U, yes.tx_change_result!.undo_id!)).status).toBe('undone');
    expect(await repo.getTransaction(U, id)).toBeNull();
  });

  it('sửa → hoàn tác trả về số và danh mục cũ; xoá → hoàn tác ghi lại khoản đó', async () => {
    const d = deps();
    const r = await handleChat(d, U, 's1', 'vừa uống trà sữa 55k');
    await handleChat(d, U, 's1', 'ok', undefined, { pendingProposalId: r.tx_change!.id });

    const edit = await handleChat(d, U, 's1', 'Sửa khoản vừa rồi thành 45k');
    const edited = await handleChat(d, U, 's1', 'đồng ý', undefined, { pendingProposalId: edit.tx_change!.id });
    const txId = edit.tx_change!.tx_id!;
    expect((await repo.getTransaction(U, txId))!.amount).toBe(45_000);
    const u1 = await undoTxChange(d, U, edited.tx_change_result!.undo_id!);
    expect(u1.reply).toContain('về lại 55.000đ (Ăn uống)');
    expect((await repo.getTransaction(U, txId))!.amount).toBe(55_000);

    const del = await handleChat(d, U, 's1', 'xoá khoản vừa rồi');
    const deleted = await handleChat(d, U, 's1', 'ừ', undefined, { pendingProposalId: del.tx_change!.id });
    expect(await repo.getTransaction(U, txId)).toBeNull();
    const u2 = await undoTxChange(d, U, deleted.tx_change_result!.undo_id!);
    expect(u2.reply).toContain('Đã khôi phục khoản "Uống trà sữa" 55.000đ.');
    const back = (await list()).filter((t) => t.amount === 55_000 && t.description === 'Uống trà sữa');
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ category: 'food', date: ctx.today });
  });
});

describe('API: POST /api/chat/tx-change/undo', () => {
  let app: ReturnType<typeof createApp>['app'];
  beforeEach(() => {
    app = createApp({ cfg: loadConfig(), repo }).app;
  });

  it('nút Lưu trả mã hoàn tác; hoàn tác 200 rồi 409; mã hỏng / của user khác → 410', async () => {
    const before = (await list()).length;
    const r = (await request(app).post('/api/chat').set(H).send({ message: 'vừa đổ xăng 80k', session_id: 's1' }).expect(200)).body as ChatResponse;
    const ok = (await request(app).post('/api/chat/tx-change/confirm').set(H).send({ session_id: 's1', proposal_id: r.tx_change!.id }).expect(200)).body as TxChangeActionResponse;
    expect(ok.undo_id).toMatch(/^txu\./);
    expect((await list()).length).toBe(before + 1);

    await request(app).post('/api/chat/tx-change/undo').set({ 'x-demo-user': 'demo2' }).send({ session_id: 's1', undo_id: ok.undo_id }).expect(410);
    await request(app).post('/api/chat/tx-change/undo').set(H).send({ session_id: 's1', undo_id: 'txu.abc.def' }).expect(410);
    await request(app).post('/api/chat/tx-change/undo').set(H).send({ session_id: 's1', undo_id: r.tx_change!.id }).expect(400);
    const u = (await request(app).post('/api/chat/tx-change/undo').set(H).send({ session_id: 's1', undo_id: ok.undo_id }).expect(200)).body as TxChangeUndoResponse;
    expect(u.status).toBe('undone');
    expect((await list()).length).toBe(before);
    const again = await request(app).post('/api/chat/tx-change/undo').set(H).send({ session_id: 's1', undo_id: ok.undo_id }).expect(409);
    expect(again.body.error).toMatchObject({ code: 'stale_undo', message: 'Thay đổi này đã được hoàn tác rồi.' });
  });
});
