import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { CATEGORY_ICONS, CATEGORY_LABELS, isDefaultCategory, WRAPPED_MIN_DAYS, type CategoryKey, type WrappedResponse } from '@app/shared';
import type { BudgetRow, Repo } from '../data/types';
import type { LlmGateway } from '../llm/gateway';
import { phraseWrapped } from '../llm/wrapped';
import { addDays, addMonths, currentMonthVN, daysInMonth, firstDayOfMonth, monthOf, previousMonth } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { streakHistory } from '../services/streak';
import { activeDays, buildWrapped } from '../services/wrapped';

/** Xem lại được tổng kết của 12 tháng gần nhất, như Lịch sử giao dịch. */
export const WRAPPED_MONTHS_BACK = 12;
/** Đủ cho cửa sổ hồ sơ streak (30 ngày) trước ngày đầu tháng. */
const STREAK_PAD_DAYS = 40;

/**
 * Tổng kết tháng (GET /api/wrapped?month=YYYY-MM, mặc định tháng trước). Tính khi đọc, không lưu.
 * Có `llm` thì câu `line` của từng thẻ được viết lại (llm/wrapped.ts); lỗi hoặc bị chặn thì giữ câu mẫu.
 */
export function wrappedRouter(repo: Repo, auth: RequestHandler, llm?: LlmGateway): Router {
  const r = Router();

  r.get('/wrapped', auth, async (req, res) => {
    const userId = userIdOf(res);
    const current = currentMonthVN();
    const month = z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Tháng không hợp lệ')
      .optional()
      .parse(req.query.month) ?? previousMonth(current);
    if (month > current || month < addMonths(current, -WRAPPED_MONTHS_BACK)) {
      throw new HttpError(400, 'invalid_month', `Chỉ xem được tổng kết trong ${WRAPPED_MONTHS_BACK} tháng gần nhất.`);
    }
    const first = firstDayOfMonth(month);
    const last = addDays(first, daysInMonth(month) - 1);
    const from = addDays(first, -STREAK_PAD_DAYS);
    const months: string[] = [];
    for (let d = from; d <= last; d = addDays(d, 1)) if (months.at(-1) !== monthOf(d)) months.push(monthOf(d));
    const [txns, override, reallocations, ...budgetList] = await Promise.all([
      repo.listTransactions(userId, from, last),
      repo.getDailyGoal(userId),
      repo.listReallocations(userId, 500),
      ...months.map((m) => repo.listBudgets(userId, m)),
    ]);
    const budgets: Record<string, BudgetRow[]> = Object.fromEntries(months.map((m, i) => [m, budgetList[i] ?? []]));

    const days = activeDays(txns, month);
    const empty = (reason: WrappedResponse['reason']): WrappedResponse => ({ month, available: false, reason, active_days: days, cards: [], share: null });
    if (month === current) return void res.json(empty('not_ended'));
    if (days < WRAPPED_MIN_DAYS) return void res.json(empty('too_few_days'));

    const label = (key: CategoryKey) => {
      const b = (budgets[month] ?? []).find((x) => x.key === key);
      if (b) return { label: b.label, icon: b.icon };
      return isDefaultCategory(key) ? { label: CATEGORY_LABELS[key], icon: CATEGORY_ICONS[key] } : { label: 'Danh mục đã xoá', icon: 'tag' };
    };
    const w = buildWrapped({
      month,
      prevMonth: previousMonth(month),
      txns,
      reallocations,
      streakDays: streakHistory({ today: last, txns, budgets, override }, daysInMonth(month)),
      label,
    });
    const cards = llm ? await phraseWrapped(llm, w.cards) : w.cards;
    const body: WrappedResponse = { month, available: true, reason: null, active_days: w.activeDays, cards, share: w.share };
    res.json(body);
  });

  return r;
}
