import { CATEGORY_ICONS, isDefaultCategory, isFixedCost, type BudgetProposalResponse } from '@app/shared';
import type { Repo } from '../data/types';
import { addDays, addMonths, cycleOf, todayVN } from '../lib/time';
import { proposeBudget, spentMap, type PeriodData } from './planning';

/**
 * Đề xuất ngân sách kỳ sau cho một người dùng: dùng chung cho GET /budget/proposal và tool get_budget_proposal của
 * trợ lý, để lời khuyên trong chat và màn Ngân sách luôn ra cùng một con số (QC vòng 4).
 */
export async function buildBudgetProposal(repo: Repo, userId: string, today = todayVN()): Promise<BudgetProposalResponse> {
  const cycle = cycleOf(await repo.getPayday(userId));
  const month = cycle.of(today);
  const keys = [addMonths(month, -2), addMonths(month, -1)];
  const [budgets, txns, old, reallocs] = await Promise.all([
    repo.listBudgets(userId, month),
    repo.listTransactions(userId, cycle.start(month), today),
    repo.listTransactions(userId, cycle.start(keys[0]!), addDays(cycle.start(month), -1)),
    repo.listReallocations(userId, 50),
  ]);
  const periods: PeriodData[] = [];
  for (const k of keys) {
    const rows = old.filter((t) => cycle.of(t.date) === k);
    if (rows.length === 0) continue;
    periods.push({ key: k, spent: spentMap(rows), reallocs: reallocs.filter((x) => x.month === k) });
  }
  // Kỳ đang chạy: ngoại suy chi linh hoạt tới cuối kỳ (chi cố định giữ nguyên).
  const elapsed = cycle.dayIndex(today);
  const days = cycle.days(month);
  if (txns.length > 0 && elapsed >= 7) {
    const m = spentMap(txns);
    for (const [k, v] of m) if (!isFixedCost(k)) m.set(k, Math.round((v / elapsed) * days));
    periods.push({ key: month, spent: m, reallocs: reallocs.filter((x) => x.month === month) });
  }
  const items = proposeBudget({ current: budgets, periods });
  return {
    month: addMonths(month, 1),
    basedOn: periods.map((p) => p.key),
    totalCurrent: budgets.reduce((s, b) => s + (b.limit ?? 0), 0),
    totalProposed: items.reduce((s, x) => s + (x.proposed ?? 0), 0),
    items: items.map((x) => ({ ...x, icon: x.icon || (isDefaultCategory(x.key) ? CATEGORY_ICONS[x.key] : 'tag') })),
    ready: periods.length > 0 && budgets.some((b) => (b.limit ?? 0) > 0),
  };
}
