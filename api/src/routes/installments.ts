import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { CATEGORY_LABELS, type CancelInstallmentResponse, type CategoryKey, type InstallmentsResponse } from '@app/shared';
import type { Repo } from '../data/types';
import { addDays, addMonths, cycleOf, todayVN } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import {
  applyToSavedBudgets,
  ensureInstallmentsDue,
  installmentDueIn,
  installmentNote,
  installmentSchedule,
  installmentView,
  MAX_MONTHS,
  MIN_MONTHS,
} from '../services/installment';

const CategoryKeyZ = z.string().regex(/^(food|transport|shopping|entertainment|bills|other|custom_[a-z0-9_-]+)$/);
/** Ngày mua cũ nhất được nhận (mua từ tháng trước, giờ mới ghi). */
const MAX_BACKDATE_DAYS = 62;
/** Mỗi người dùng kiểm kỳ đến hạn tối đa một lần mỗi phút (mọi request có đăng nhập). */
const DUE_CHECK_MS = 60_000;

/**
 * Bọc middleware đăng nhập: sau khi xác thực, ghi các kỳ trả góp đã tới hạn (tính lúc đọc, không cron). Lỗi ở bước này
 * không chặn request; mỗi người dùng tối đa một lần mỗi phút.
 */
export function withInstallmentsDue(auth: RequestHandler, repo: Repo): RequestHandler {
  const lastCheck = new Map<string, number>();
  return (req: Request, res: Response, next: NextFunction) =>
    auth(req, res, (err?: unknown) => {
      if (err) return next(err);
      const userId = res.locals.userId as string | undefined;
      const now = Date.now();
      if (!userId || (lastCheck.get(userId) ?? 0) > now - DUE_CHECK_MS) return next();
      lastCheck.set(userId, now);
      if (lastCheck.size > 10_000) lastCheck.clear();
      repo
        .getPayday(userId)
        .then((payday) => ensureInstallmentsDue(repo, userId, cycleOf(payday), todayVN()))
        .catch((e) => console.warn('[installments] ghi kỳ đến hạn lỗi', e))
        .finally(() => next());
    });
}

/**
 * Trả góp mô phỏng (#14 mục 3):
 * - GET /installments: các khoản trả góp, lịch từng kỳ, tổng kỳ này và kỳ sau;
 * - POST /installments: lưu một khoản mua trả góp (món mới hoặc chuyển một khoản chi vừa ghi);
 * - DELETE /installments/:id: huỷ các kỳ chưa tới hạn.
 */
export function installmentsRouter(repo: Repo, auth: RequestHandler): Router {
  const r = Router();

  r.get('/installments', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const today = todayVN();
    const cycle = cycleOf(await repo.getPayday(userId));
    await ensureInstallmentsDue(repo, userId, cycle, today);
    const rows = await repo.installments.listInstallments(userId);
    const month = cycle.of(today);
    const next = addMonths(month, 1);
    const thisAmount = installmentDueIn(rows, cycle, month);
    const body: InstallmentsResponse = {
      installments: rows.map((x) => installmentView(x, cycle, today)),
      this_period: { month, amount: thisAmount },
      next_period: { month: next, amount: installmentDueIn(rows, cycle, next) },
      note: installmentNote(thisAmount),
    };
    res.json(body);
  });

  r.post('/installments', auth, idempotent(repo, 'installments'), async (req, res) => {
    const userId = userIdOf(res);
    const today = todayVN();
    const b = z
      .object({
        title: z.string().trim().min(1).max(80).optional(),
        total: z.number().int().positive().max(2_000_000_000).optional(),
        months: z.number().int(),
        category: CategoryKeyZ.optional(),
        transaction_id: z.uuid().optional(),
        purchase_date: z.iso.date().optional(),
      })
      .parse(req.body);
    if (b.months < MIN_MONTHS || b.months > MAX_MONTHS) throw new HttpError(400, 'months_out_of_range', `Số kỳ trả góp từ ${MIN_MONTHS} đến ${MAX_MONTHS} tháng.`);
    const cycle = cycleOf(await repo.getPayday(userId));

    let title: string;
    let total: number;
    let category: CategoryKey;
    let purchaseDate: string;
    let merchant: string | null = null;
    const tx = b.transaction_id ? await repo.getTransaction(userId, b.transaction_id) : null;
    if (b.transaction_id) {
      if (!tx) throw new HttpError(404, 'not_found', 'Không tìm thấy khoản chi');
      if (tx.isIncome || tx.category === 'bills' || cycle.of(tx.date) !== cycle.of(today)) {
        throw new HttpError(400, 'not_convertible', 'Chỉ chuyển được khoản chi mua hàng ghi trong tháng này sang trả góp.');
      }
      title = tx.description?.trim() || tx.merchant || CATEGORY_LABELS[tx.category as keyof typeof CATEGORY_LABELS] || 'Khoản mua';
      total = tx.amount;
      category = tx.category;
      purchaseDate = tx.date;
      merchant = tx.merchant;
    } else {
      if (!b.title || !b.total) throw new HttpError(400, 'invalid_input', 'Nhập tên món và giá mua.');
      title = b.title;
      total = b.total;
      category = (b.category ?? 'shopping') as CategoryKey;
      purchaseDate = b.purchase_date ?? today;
      if (purchaseDate > today || purchaseDate < addDays(today, -MAX_BACKDATE_DAYS)) {
        throw new HttpError(400, 'invalid_input', `Ngày mua trong ${MAX_BACKDATE_DAYS} ngày gần đây, không sau hôm nay.`);
      }
    }
    if (total < b.months * 1000 || total < 100_000) throw new HttpError(400, 'too_small', 'Khoản dưới 100.000đ thì không cần trả góp.');
    // Lịch phải dựng được trước khi gỡ khoản chi
    installmentSchedule(total, b.months, purchaseDate, cycle);

    const row = await repo.installments.addInstallment({ userId, title, total, months: b.months, category, purchaseDate, merchant, fromTransaction: !!tx });
    if (tx) await repo.deleteTransaction(userId, tx.id);
    await applyToSavedBudgets(repo, row, cycle, 1);
    await ensureInstallmentsDue(repo, userId, cycle, today);
    const saved = (await repo.installments.getInstallment(userId, row.id))!;
    res.status(201).json(installmentView(saved, cycle, today));
  });

  r.delete('/installments/:id', auth, async (req, res) => {
    const userId = userIdOf(res);
    const today = todayVN();
    const cycle = cycleOf(await repo.getPayday(userId));
    await ensureInstallmentsDue(repo, userId, cycle, today);
    const canceled = await repo.installments.cancelInstallment(userId, String(req.params.id));
    if (!canceled) {
      const exists = await repo.installments.getInstallment(userId, String(req.params.id));
      throw exists ? new HttpError(409, 'already_canceled', 'Khoản trả góp này đã huỷ.') : new HttpError(404, 'not_found', 'Không tìm thấy khoản trả góp');
    }
    // Trả lại ngân sách các tháng đã lưu có kỳ chưa trả
    await applyToSavedBudgets(repo, canceled, cycle, -1, canceled.paidCount + 1);
    let restored: string | null = null;
    if (canceled.paidCount === 0 && canceled.fromTransaction) {
      const tx = await repo.addTransaction({
        userId,
        amount: canceled.total,
        category: canceled.category,
        merchant: canceled.merchant,
        date: canceled.purchaseDate,
        description: canceled.title,
        isIncome: false,
        createdAt: new Date().toISOString(),
      });
      restored = tx.id;
    }
    const body: CancelInstallmentResponse = { installment: installmentView(canceled, cycle, today), restored_transaction_id: restored };
    res.json(body);
  });

  return r;
}
