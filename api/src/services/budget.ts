import { CATEGORY_ICONS, CATEGORY_LABELS, isDefaultCategory, type BudgetStatus, type CategoryBudgetView, type DashboardResponse } from '@app/shared';
import type { AlertEventRow, BudgetRow, TransactionRow } from '../data/types';

/** US-01 rule 2: xanh <70%, vàng 70–90%, đỏ ≥90%; vượt khi spent > limit. */
export function statusOf(spent: number, limit: number | null): BudgetStatus {
  if (limit === null) return 'none';
  if (limit <= 0) return spent > 0 ? 'over' : 'green';
  if (spent > limit) return 'over';
  const pct = spent / limit;
  if (pct >= 0.9) return 'danger';
  if (pct >= 0.7) return 'warning';
  return 'green';
}

const STATUS_RANK: Record<BudgetStatus, number> = { over: 0, danger: 1, warning: 2, green: 3, none: 4 };

export function spentByCategory(txns: TransactionRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of txns) {
    if (t.isIncome) continue;
    m.set(t.category, (m.get(t.category) ?? 0) + t.amount);
  }
  return m;
}

/** Module tính ngân sách dùng chung cho dashboard, tái phân bổ và chat. */
export function buildCategoryViews(
  budgets: BudgetRow[],
  txns: TransactionRow[],
  openAlerts: AlertEventRow[] = [],
): CategoryBudgetView[] {
  const spent = spentByCategory(txns);
  const views: CategoryBudgetView[] = budgets.map((b) => {
    const s = spent.get(b.key) ?? 0;
    return {
      key: b.key,
      label: b.label,
      icon: b.icon,
      priority: b.priority,
      limit: b.limit,
      spent: s,
      remaining: b.limit === null ? null : b.limit - s,
      pct: b.limit === null || b.limit === 0 ? null : Math.round((s / b.limit) * 1000) / 1000,
      status: statusOf(s, b.limit),
      hasAlert: openAlerts.some((a) => a.category === b.key && a.status === 'open'),
    };
  });
  // US-01 rule 4: giao dịch thuộc danh mục chưa có trong ngân sách vẫn hiện
  for (const [key, s] of spent) {
    if (!views.some((v) => v.key === key)) {
      views.push({
        key: key as CategoryBudgetView['key'],
        label: isDefaultCategory(key) ? CATEGORY_LABELS[key] : key,
        icon: isDefaultCategory(key) ? CATEGORY_ICONS[key] : 'tag',
        priority: 2,
        limit: null,
        spent: s,
        remaining: null,
        pct: null,
        status: 'none',
        hasAlert: false,
      });
    }
  }
  // US-01 rule 5: vượt / gần hết lên đầu
  return views.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || (b.pct ?? 0) - (a.pct ?? 0));
}

/**
 * Tổng đã chi để so với tổng hạn mức: chỉ danh mục có hạn mức (danh mục để trống vẫn hiện số đã chi trong danh sách).
 * Kỳ chưa đặt hạn mức nào thì cộng tất cả, để Tổng quan kỳ cũ vẫn có số.
 */
export function spentTracked(categories: { limit: number | null; spent: number }[]): number {
  const tracked = categories.filter((c) => c.limit !== null);
  return (tracked.length ? tracked : categories).reduce((s, c) => s + c.spent, 0);
}

export function buildDashboard(
  month: string,
  budgets: BudgetRow[],
  txns: TransactionRow[],
  openAlerts: AlertEventRow[] = [],
): DashboardResponse {
  const categories = buildCategoryViews(budgets, txns, openAlerts);
  return {
    month,
    totalLimit: budgets.reduce((s, b) => s + (b.limit ?? 0), 0),
    // Chỉ cộng danh mục có hạn mức: danh mục chưa đặt (hạn mức null) vẫn hiện số đã chi trong danh sách nhưng không làm
    // "còn chi được" âm khi không danh mục nào vượt (QC vòng 4, R4-963)
    totalSpent: spentTracked(categories),
    categories,
  };
}
