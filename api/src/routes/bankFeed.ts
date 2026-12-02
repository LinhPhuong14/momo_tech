import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { formatVND, type BankClassifyResponse, type BankEventsResponse, type BankSyncResponse, type CategoryKey, type SplitMatchResult } from '@app/shared';
import type { Repo } from '../data/types';
import { addDays, cycleOf, todayVN } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { bankEventView, FIRST_WINDOW_MS, simulateBankWindow, SYNC_MIN_MS } from '../services/bankFeed';
import { bankOf } from '../services/bankLink';
import { fundDebts, matchFundIncoming, newEntry, updateFundWithRetry } from '../services/funds';
import { isTimelineUser } from '../services/timeline';
import { applyIncoming, openDebts } from './splits';

const CategoryKeyZ = z.string().regex(/^(food|transport|shopping|entertainment|bills|other|custom_[a-z0-9_-]+)$/);
const Money = z.number().int().positive().max(500_000_000);
/** Lịch sử dùng để đoán mục chi và sinh số tiền mô phỏng. */
const HISTORY_DAYS = 60;

/**
 * Khoản từ ngân hàng liên kết chưa phân loại (Linh 02/12, #14):
 * - POST /bank/sync: đồng bộ số dư các ngân hàng đã liên kết (bản thử: mô phỏng), tiền về tự đối chiếu chia tiền;
 * - GET /bank/events?status=: danh sách, mới nhất trước, kèm gợi ý mục chi;
 * - POST /bank/events/:id/classify: ghi thành một hoặc nhiều khoản chi (tổng đúng bằng số tiền giảm);
 * - POST /bank/events/:id/skip: không phải khoản chi (chuyển giữa tài khoản của mình...).
 */
export function bankFeedRouter(repo: Repo, auth: RequestHandler): Router {
  const r = Router();

  async function context(userId: string) {
    const today = todayVN();
    const [history, payday] = await Promise.all([repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today), repo.getPayday(userId)]);
    const budgets = await repo.listBudgets(userId, cycleOf(payday).of(today));
    return { history, budgets };
  }
  const pendingCount = async (userId: string) => (await repo.bankFeed.listBankEvents(userId, 'pending')).length;

  r.post('/bank/sync', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const u = await repo.getUser(userId);
    const links = await repo.listBankLinks(userId);
    const empty = async (enabled: boolean): Promise<BankSyncResponse> => ({ enabled, banks: links.length, added: [], matched: [], pending_count: await pendingCount(userId) });
    // Tài khoản thật: chưa nối ngân hàng thật nên không sinh gì
    if (!u || !isTimelineUser(u)) return res.json(await empty(false));
    if (links.length === 0) return res.json(await empty(true));
    const { history, budgets } = await context(userId);
    const funds = await repo.funds.listFunds(userId);
    const debts = [...(await openDebts(repo, userId)).map((d) => ({ name: d.name, owed: d.owed, code: d.splitCode })), ...fundDebts(funds)];
    const now = Date.now();
    const toAdd: Parameters<typeof repo.bankFeed.addBankEvents>[0] = [];
    for (const link of links) {
      const last = await repo.bankFeed.lastBankSync(userId, link.id);
      const fromMs = last ? Date.parse(last) : now - FIRST_WINDOW_MS;
      if (now - fromMs < SYNC_MIN_MS) continue;
      toAdd.push(...simulateBankWindow(link, history, new Date(fromMs).toISOString(), new Date(now).toISOString(), `${userId}|${link.id}|${now}`, debts, last === null));
    }
    const added = await repo.bankFeed.addBankEvents(toAdd);
    // Tiền về: đối chiếu chia tiền; khớp chắc chắn thì ghi khoản thu và đánh dấu đã trả
    const matched: SplitMatchResult[] = [];
    const fundMatched: NonNullable<BankSyncResponse['fund_matched']> = [];
    for (const e of added.filter((x) => x.direction === 'in' && x.senderName)) {
      // Tiền góp quỹ chung (nội dung có mã quỹ Q…): ghi lần góp, không phải khoản thu của bạn
      const fm = matchFundIncoming(funds, { senderName: e.senderName!, amount: e.amount, memo: e.memo ?? '' });
      if (fm) {
        const ok = await updateFundWithRetry(repo, userId, fm.fund.id, (f) => ({
          entries: [...f.entries, newEntry({ kind: 'contribution', memberId: fm.memberId, amount: e.amount, description: `${e.senderName} chuyển khoản`, date: e.date, txId: null, source: 'bank' })],
        })).catch(() => null);
        if (ok) {
          const done = await repo.bankFeed.resolveBankEvent(userId, e.id, 'matched', []);
          if (done) Object.assign(e, done);
          fundMatched.push({ fund_id: fm.fund.id, fund_title: fm.fund.title, member_name: fm.fund.members.find((x) => x.id === fm.memberId)?.name ?? '', amount: e.amount });
          continue;
        }
      }
      const m = await applyIncoming(repo, userId, { senderName: e.senderName!, amount: e.amount, memo: e.memo ?? '' });
      if (m.decision !== 'auto') continue;
      const tx = await repo.addTransaction({
        userId,
        amount: e.amount,
        category: 'income_repay' as never,
        merchant: `${bankOf(e.bankCode)?.shortName ?? e.bankCode} •••• ${e.last4}`,
        date: e.date,
        description: e.memo,
        isIncome: true,
      });
      const done = await repo.bankFeed.resolveBankEvent(userId, e.id, 'matched', [tx.id]);
      if (done) Object.assign(e, done);
      matched.push(m);
    }
    const body: BankSyncResponse = {
      enabled: true,
      banks: links.length,
      added: added.map((e) => bankEventView(e, history, budgets)),
      matched,
      ...(fundMatched.length ? { fund_matched: fundMatched } : {}),
      pending_count: await pendingCount(userId),
    };
    res.json(body);
  });

  r.get('/bank/events', auth, async (req, res) => {
    const userId = userIdOf(res);
    const status = z.enum(['pending', 'classified', 'skipped', 'matched']).optional().parse(req.query.status);
    const [events, { history, budgets }] = await Promise.all([repo.bankFeed.listBankEvents(userId, status), context(userId)]);
    const body: BankEventsResponse = { events: events.map((e) => bankEventView(e, history, budgets)), pending_count: await pendingCount(userId) };
    res.json(body);
  });

  const ClassifyBody = z.object({
    items: z
      .array(z.object({ amount: Money, category: CategoryKeyZ, description: z.string().trim().max(80).optional() }).strict())
      .min(1)
      .max(5),
  }).strict();

  r.post('/bank/events/:id/classify', auth, idempotent(repo, 'bank_classify'), async (req, res) => {
    const userId = userIdOf(res);
    const b = ClassifyBody.parse(req.body);
    const e = await repo.bankFeed.getBankEvent(userId, String(req.params.id));
    if (!e) throw new HttpError(404, 'not_found', 'Không tìm thấy khoản này.');
    if (e.status !== 'pending') throw new HttpError(409, 'already_resolved', 'Khoản này đã được xử lý rồi.');
    if (e.direction !== 'out') throw new HttpError(400, 'not_spending', 'Đây là tiền về, không ghi thành khoản chi được.');
    const total = b.items.reduce((s, i) => s + i.amount, 0);
    if (total !== e.amount) {
      throw new HttpError(400, 'amount_mismatch', `Tổng các khoản là ${formatVND(total)}, cần đúng ${formatVND(e.amount)} như số dư đã giảm.`);
    }
    const { budgets } = await context(userId);
    const known = new Set(budgets.map((x) => x.key as string));
    // Mục mặc định luôn có; mục tự tạo phải còn trong ngân sách tháng này
    const bad = b.items.find((i) => i.category.startsWith('custom_') && !known.has(i.category));
    if (bad) throw new HttpError(400, 'unknown_category', 'Mục chi này không có trong ngân sách của bạn.');
    const merchant = `${bankOf(e.bankCode)?.shortName ?? e.bankCode} •••• ${e.last4}`;
    const rows = [];
    for (const i of b.items) {
      rows.push(await repo.addTransaction({ userId, amount: i.amount, category: i.category as CategoryKey, merchant, date: e.date, description: i.description || null, isIncome: false }));
    }
    const done = await repo.bankFeed.resolveBankEvent(userId, e.id, 'classified', rows.map((t) => t.id));
    if (!done) {
      // Có yêu cầu khác xử lý dòng này cùng lúc: bỏ các khoản vừa ghi để không ghi trùng
      for (const t of rows) await repo.deleteTransaction(userId, t.id);
      throw new HttpError(409, 'already_resolved', 'Khoản này đã được xử lý rồi.');
    }
    const { history } = await context(userId);
    const body: BankClassifyResponse = { event: bankEventView(done, history, budgets), transaction_ids: rows.map((t) => t.id), pending_count: await pendingCount(userId) };
    res.status(201).json(body);
  });

  r.post('/bank/events/:id/skip', auth, async (req, res) => {
    const userId = userIdOf(res);
    z.object({ reason: z.enum(['own_transfer', 'not_spending', 'duplicate']) }).strict().parse(req.body);
    const done = await repo.bankFeed.resolveBankEvent(userId, String(req.params.id), 'skipped', []);
    if (!done) {
      const e = await repo.bankFeed.getBankEvent(userId, String(req.params.id));
      throw e ? new HttpError(409, 'already_resolved', 'Khoản này đã được xử lý rồi.') : new HttpError(404, 'not_found', 'Không tìm thấy khoản này.');
    }
    const { history, budgets } = await context(userId);
    res.json({ event: bankEventView(done, history, budgets), pending_count: await pendingCount(userId) });
  });

  return r;
}
