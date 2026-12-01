import type { BudgetAlert, CategoryKey } from '@app/shared';
import type { Repo } from '../data/types';
import { todayVN, type Cycle } from '../lib/time';
import { buildCategoryViews } from './budget';
import { evaluateAlert } from './reallocation';

/**
 * Sau khi ghi hoặc sửa khoản chi: tính lại các danh mục bị ảnh hưởng; danh mục nào chạm 90% hoặc vượt lần đầu ở mức đó
 * thì lưu cảnh báo và trả về (US-03 rule 1–2). Dùng chung cho POST/PATCH /transactions và ghi chi từ chat.
 */
export async function raiseAlerts(repo: Repo, userId: string, cycle: Cycle, month: string, categories: CategoryKey[]): Promise<BudgetAlert[]> {
  const last = month === cycle.current() ? todayVN() : cycle.end(month);
  const [budgets, txns, alerts] = await Promise.all([repo.listBudgets(userId, month), repo.listTransactions(userId, cycle.start(month), last), repo.listAlerts(userId, month)]);
  const views = buildCategoryViews(budgets, txns, alerts);
  const out: BudgetAlert[] = [];
  for (const key of new Set(categories)) {
    const view = views.find((v) => v.key === key);
    const hit = view ? evaluateAlert(view, month, alerts) : null;
    if (!hit) continue;
    await repo.addAlert({ ...hit.event, userId, createdAt: new Date().toISOString() });
    out.push(hit.alert);
  }
  return out;
}
