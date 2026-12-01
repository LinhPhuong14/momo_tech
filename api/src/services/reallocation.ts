import { formatVND, type BudgetAlert, type CategoryBudgetView, type CategoryKey, type ReallocationSuggestion } from '@app/shared';
import type { AlertEventRow } from '../data/types';

/**
 * US-03: hàm thuần, không đụng DB.
 * Khác spec 5.1 (đã báo trong review, vấn đề #5): loại danh mục ưu tiên Cao (3),
 * chỉ dùng chúng khi không còn nguồn nào khác.
 */
export function suggestReallocation(
  views: CategoryBudgetView[],
  exceeded: CategoryKey,
  max = 3,
): { excess: number; suggestions: ReallocationSuggestion[]; noSource: boolean } {
  const target = views.find((v) => v.key === exceeded);
  if (!target || target.limit === null) return { excess: 0, suggestions: [], noSource: true };
  const excess = Math.max(0, target.spent - target.limit);
  if (excess === 0) return { excess, suggestions: [], noSource: false };

  const withRoom = views.filter((v) => v.key !== exceeded && v.remaining !== null && v.remaining > 0);
  const preferred = withRoom.filter((v) => v.priority < 3);
  const pool = preferred.length > 0 ? preferred : withRoom;
  pool.sort((a, b) => a.priority - b.priority || (b.remaining ?? 0) - (a.remaining ?? 0));

  const suggestions = pool.slice(0, max).map((src): ReallocationSuggestion => {
    const remaining = src.remaining ?? 0;
    const transfer = Math.min(remaining, excess);
    return {
      fromCategory: src.key,
      fromLabel: src.label,
      toCategory: target.key,
      toLabel: target.label,
      transferAmount: transfer,
      fromRemainingAfter: remaining - transfer,
      fromPriority: src.priority,
      explanation: templateExplanation(src.label, remaining, src.priority, transfer, target.label),
    };
  });
  return { excess, suggestions, noSource: suggestions.length === 0 };
}

export function templateExplanation(
  fromLabel: string,
  fromRemaining: number,
  fromPriority: 1 | 2 | 3,
  transfer: number,
  toLabel: string,
): string {
  const partial = transfer < fromRemaining ? '' : ' (dùng hết phần dư)';
  // Ưu tiên 1 = mục dự phòng người dùng chọn ở màn Ngân sách
  return `${fromLabel} còn dư ${formatVND(fromRemaining)}${fromPriority === 1 ? ' (mục dự phòng)' : ''}. Chuyển ${formatVND(transfer)} sang ${toLabel}${partial}.`;
}

/**
 * US-03 rule 1, 2, 7: xét cảnh báo sau khi thêm giao dịch.
 * Mỗi (danh mục, mức, limit) chỉ báo 1 lần; limit đổi thì được báo lại.
 */
export function evaluateAlert(
  view: CategoryBudgetView,
  month: string,
  existing: AlertEventRow[],
): { alert: BudgetAlert; event: Omit<AlertEventRow, 'userId' | 'createdAt'> } | null {
  if (view.limit === null || view.limit <= 0) return null;
  const level: 'near' | 'over' | null = view.spent > view.limit ? 'over' : view.spent / view.limit >= 0.9 ? 'near' : null;
  if (!level) return null;
  const already = existing.some(
    (a) => a.category === view.key && a.level === level && a.limitSnapshot === view.limit,
  );
  if (already) return null;
  const remaining = view.limit - view.spent;
  const excess = Math.max(0, -remaining);
  const message =
    level === 'over'
      ? `${view.label} vượt ngân sách ${formatVND(excess)}`
      : `Ngân sách ${view.label} còn lại ${formatVND(remaining)}`;
  return {
    alert: { category: view.key, label: view.label, level, spent: view.spent, limit: view.limit, remaining, excess, message },
    event: { month, category: view.key, level, limitSnapshot: view.limit, status: 'open' },
  };
}
