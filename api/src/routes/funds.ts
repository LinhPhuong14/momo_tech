import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { ACCOUNT_RE, cleanAccount, formatVND, transferMemo, type CategoryKey, type FundsResponse } from '@app/shared';
import type { FundRow } from '../data/fundTypes';
import type { Repo } from '../data/types';
import { cycleOf, todayVN } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { bankOf } from '../services/bankLink';
import { fundTotals, fundView, newEntry, newFundCode, updateFundWithRetry } from '../services/funds';

const CategoryKeyZ = z.string().regex(/^(food|transport|shopping|entertainment|bills|other|custom_[a-z0-9_-]+)$/);
const Money = z.number().int().positive().max(500_000_000);
const MAX_MEMBERS = 40;
const MAX_ENTRIES = 500;

/**
 * Quỹ chung nhóm (#14, Linh 02/12):
 * - GET /funds, GET /funds/:id;
 * - POST /funds: tạo quỹ (bạn là thủ quỹ), thành viên và mức góp;
 * - POST /funds/:id/contributions: ghi một lần góp (của bạn thì thêm khoản chi cá nhân "Góp quỹ …");
 * - POST /funds/:id/expenses: chi từ quỹ (không tính vào ngân sách cá nhân);
 * - DELETE /funds/:id/entries/:entryId: xoá một lần góp/chi ghi nhầm; DELETE /funds/:id: xoá quỹ.
 */
export function fundsRouter(repo: Repo, auth: RequestHandler): Router {
  const r = Router();

  const load = async (userId: string, id: string): Promise<FundRow> => {
    const f = await repo.funds.getFund(userId, id);
    if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy quỹ');
    return f;
  };
  /** Ngày ghi: trong kỳ ngân sách hiện tại, không sau hôm nay. */
  const dateIn = async (userId: string, d: string | undefined) => {
    const today = todayVN();
    if (!d) return today;
    const cycle = cycleOf(await repo.getPayday(userId));
    if (d > today || d < cycle.start(cycle.of(today))) throw new HttpError(400, 'invalid_date', 'Ngày ghi trong tháng này và không sau hôm nay.');
    return d;
  };
  const busy = (e: unknown) => {
    if (e instanceof Error && e.message === 'fund_busy') throw new HttpError(409, 'conflict', 'Quỹ vừa được cập nhật ở nơi khác, bạn thử lại nhé.');
    throw e;
  };

  r.get('/funds', auth, async (_req, res) => {
    const body: FundsResponse = { funds: (await repo.funds.listFunds(userIdOf(res))).map(fundView) };
    res.json(body);
  });

  r.get('/funds/:id', auth, async (req, res) => {
    res.json(fundView(await load(userIdOf(res), String(req.params.id))));
  });

  r.post('/funds', auth, idempotent(repo, 'funds'), async (req, res) => {
    const userId = userIdOf(res);
    const b = z
      .object({
        title: z.string().trim().min(1, 'Đặt tên cho quỹ.').max(80),
        category: CategoryKeyZ.optional(),
        my_pledge: z.number().int().min(0).max(500_000_000).optional(),
        members: z
          .array(z.object({ name: z.string().trim().min(1).max(40), pledge: z.number().int().min(0).max(500_000_000).optional() }))
          .min(1, 'Thêm ít nhất một người góp quỹ.')
          .max(MAX_MEMBERS - 1),
        payee: z
          .object({
            bankCode: z.string().max(16),
            account: z.preprocess((v) => (typeof v === 'string' ? cleanAccount(v) : v), z.string().regex(ACCOUNT_RE, 'Số tài khoản nhận gồm 8 đến 18 chữ số.')),
            name: z.string().trim().min(1).max(60),
          })
          .optional(),
      })
      .parse(req.body);
    if (b.payee && !bankOf(b.payee.bankCode)) throw new HttpError(400, 'unknown_bank', 'Ngân hàng chưa hỗ trợ.');
    const keys = b.members.map((m) => m.name.toLocaleLowerCase('vi'));
    if (new Set(keys).size !== keys.length) throw new HttpError(400, 'duplicate_member', 'Có hai người trùng tên, thêm chữ để phân biệt (vd "Nam A", "Nam B").');
    const me = await repo.getUser(userId);
    const f = await repo.funds.addFund({
      userId,
      code: newFundCode(),
      title: b.title,
      category: (b.category ?? 'entertainment') as CategoryKey,
      payeeBank: b.payee?.bankCode ?? null,
      payeeAccount: b.payee?.account ?? null,
      payeeName: b.payee ? transferMemo(b.payee.name) : null,
      members: [
        { id: randomUUID(), name: me?.name?.trim() || 'Bạn', isMe: true, pledge: b.my_pledge ?? 0 },
        ...b.members.map((m) => ({ id: randomUUID(), name: m.name, isMe: false, pledge: m.pledge ?? 0 })),
      ],
    });
    res.status(201).json(fundView(f));
  });

  r.post('/funds/:id/contributions', auth, idempotent(repo, 'fund_contribution'), async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ member_id: z.string().min(1).max(64), amount: Money, date: z.iso.date().optional() }).parse(req.body);
    const f0 = await load(userId, String(req.params.id));
    if (f0.closedAt) throw new HttpError(400, 'closed', 'Quỹ đã đóng.');
    const member = f0.members.find((m) => m.id === b.member_id);
    if (!member) throw new HttpError(404, 'not_found', 'Không tìm thấy người góp');
    const date = await dateIn(userId, b.date);
    // Phần bạn tự góp là khoản chi của bạn: ghi vào ngân sách cá nhân
    const tx = member.isMe
      ? await repo.addTransaction({ userId, amount: b.amount, category: f0.category, merchant: null, date, description: `Góp quỹ ${f0.title}`, isIncome: false, createdAt: new Date().toISOString() })
      : null;
    try {
      const out = await updateFundWithRetry(repo, userId, f0.id, (f) => {
        if (f.entries.length >= MAX_ENTRIES) throw new HttpError(400, 'too_many_entries', 'Quỹ đã có quá nhiều lần ghi.');
        return { entries: [...f.entries, newEntry({ kind: 'contribution', memberId: member.id, amount: b.amount, description: `${member.isMe ? 'Bạn' : member.name} góp`, date, txId: tx?.id ?? null, source: 'manual' })] };
      });
      res.status(201).json(fundView(out!));
    } catch (e) {
      if (tx) await repo.deleteTransaction(userId, tx.id);
      busy(e);
    }
  });

  r.post('/funds/:id/expenses', auth, idempotent(repo, 'fund_expense'), async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ amount: Money, description: z.string().trim().min(1, 'Ghi khoản chi là gì.').max(80), date: z.iso.date().optional() }).parse(req.body);
    const f0 = await load(userId, String(req.params.id));
    if (f0.closedAt) throw new HttpError(400, 'closed', 'Quỹ đã đóng.');
    const date = await dateIn(userId, b.date);
    try {
      const out = await updateFundWithRetry(repo, userId, f0.id, (f) => {
        const { balance } = fundTotals(f);
        if (b.amount > balance) throw new HttpError(400, 'over_balance', `Quỹ chỉ còn ${formatVND(Math.max(0, balance))}, chưa đủ cho khoản ${formatVND(b.amount)}. Nhắc mọi người góp thêm hoặc ghi số nhỏ hơn.`);
        if (f.entries.length >= MAX_ENTRIES) throw new HttpError(400, 'too_many_entries', 'Quỹ đã có quá nhiều lần ghi.');
        return { entries: [...f.entries, newEntry({ kind: 'expense', memberId: null, amount: b.amount, description: b.description, date, txId: null, source: 'manual' })] };
      });
      res.status(201).json(fundView(out!));
    } catch (e) {
      busy(e);
    }
  });

  r.delete('/funds/:id/entries/:entryId', auth, async (req, res) => {
    const userId = userIdOf(res);
    const f0 = await load(userId, String(req.params.id));
    const entryId = String(req.params.entryId);
    let removed: FundRow['entries'][number] | undefined;
    try {
      const out = await updateFundWithRetry(repo, userId, f0.id, (f) => {
        removed = f.entries.find((e) => e.id === entryId);
        if (!removed) throw new HttpError(404, 'not_found', 'Không tìm thấy lần ghi này');
        const rest = f.entries.filter((e) => e.id !== entryId);
        const after = fundTotals({ ...f, entries: rest });
        if (after.balance < 0) throw new HttpError(400, 'over_balance', `Bỏ lần góp này thì quỹ âm ${formatVND(-after.balance)}; xoá bớt khoản chi trước nhé.`);
        return { entries: rest };
      });
      if (removed?.txId) await repo.deleteTransaction(userId, removed.txId);
      res.json(fundView(out!));
    } catch (e) {
      busy(e);
    }
  });

  r.delete('/funds/:id', auth, async (req, res) => {
    const userId = userIdOf(res);
    await load(userId, String(req.params.id));
    // Các khoản "Góp quỹ" của bạn vẫn giữ trong ngân sách: tiền đó đã chi thật
    await repo.funds.deleteFund(userId, String(req.params.id));
    res.status(204).end();
  });

  return r;
}
