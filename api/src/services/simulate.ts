import { formatVND, isFixedCost, type CategoryBudgetView, type CategoryKey, type SimulateSpendResponse } from '@app/shared';
import { suggestReallocation } from './reallocation';

/**
 * "Thử trước khi chi": tính ngay tác động của một khoản sắp chi, không ghi gì.
 * Dùng lại engine ngân sách (views), engine tái phân bổ và streak đã tính sẵn của hôm nay.
 */
export interface SimulateInput {
  views: CategoryBudgetView[];
  amount: number;
  category: CategoryKey;
  label: string;
  daysLeft: number;
  streak: { count: number; dailyGoal: number | null; todaySpent: number; metToday: boolean };
}

const floor1k = (v: number) => Math.floor(v / 1000) * 1000;

/** Phần linh hoạt còn lại = tổng hạn mức linh hoạt − tổng đã chi linh hoạt (vượt ở một danh mục ăn vào phần chung). */
function flexibleLeft(views: CategoryBudgetView[]): number | null {
  const flex = views.filter((v) => v.limit !== null && v.limit > 0 && !isFixedCost(v.key));
  if (flex.length === 0) return null;
  return flex.reduce((s, v) => s + v.limit! - v.spent, 0);
}

/**
 * Mỗi ngày còn chi được = max(0, phần linh hoạt còn lại) / số ngày còn lại. Trước đây cộng max(0, còn lại) từng danh mục
 * nên khoản chi vượt một danh mục không làm số này giảm (QC vòng 5, R5-421..676).
 */
function flexiblePerDay(views: CategoryBudgetView[], daysLeft: number): number | null {
  const left = flexibleLeft(views);
  return left === null ? null : floor1k(Math.max(0, left) / Math.max(1, daysLeft));
}

export function simulateSpend(i: SimulateInput): SimulateSpendResponse {
  const before = i.views.find((v) => v.key === i.category);
  const limit = before?.limit ?? null;
  const spentAfter = (before?.spent ?? 0) + i.amount;
  // Bảng sau khi chi: chỉ danh mục được chọn đổi.
  const after: CategoryBudgetView[] = i.views.map((v) =>
    v.key !== i.category ? v : { ...v, spent: spentAfter, remaining: v.limit === null ? null : v.limit - spentAfter, pct: v.limit ? spentAfter / v.limit : null },
  );
  if (!before) after.push({ key: i.category, label: i.label, icon: 'tag', priority: 2, limit: null, spent: i.amount, remaining: null, pct: null, status: 'none', hasAlert: false });
  const remainingBefore = limit === null ? null : limit - (before?.spent ?? 0);
  const remainingAfter = limit === null ? null : limit - spentAfter;
  const status: SimulateSpendResponse['status'] =
    limit === null ? 'no_budget' : spentAfter > limit ? 'over' : spentAfter >= limit * 0.9 ? 'near' : 'ok';

  const fixed = isFixedCost(i.category);
  const goal = i.streak.dailyGoal;
  const todayAfter = i.streak.todaySpent + (fixed ? 0 : i.amount);
  const breaks = !fixed && goal !== null && todayAfter > goal && i.streak.todaySpent <= goal;
  const realloc = status === 'over' ? suggestReallocation(after, i.category) : { suggestions: [], noSource: false, excess: 0 };

  const parts: string[] = [];
  if (limit === null) parts.push(`${i.label} chưa đặt ngân sách.`);
  else if (remainingAfter! < 0) parts.push(`${i.label} sẽ vượt ${formatVND(-remainingAfter!)}.`);
  else parts.push(`${i.label} còn ${formatVND(remainingAfter!)} sau khoản này.`);
  const perDayBefore = flexiblePerDay(i.views, i.daysLeft);
  const perDayAfter = flexiblePerDay(after, i.daysLeft);
  const flexAfter = flexibleLeft(after);
  if (perDayBefore !== null && perDayAfter !== null && !fixed) {
    parts.push(
      flexAfter !== null && flexAfter < 0
        ? `Chi tiêu cả tháng (không tính hóa đơn cố định) sẽ vượt ${formatVND(-flexAfter)}, không còn mức chi mỗi ngày (trước đó ${formatVND(perDayBefore)}/ngày).`
        : `Mỗi ngày còn chi được ${formatVND(perDayAfter)} (trước đó ${formatVND(perDayBefore)}).`,
    );
  }
  if (breaks) parts.push(i.streak.count > 0 ? `Chuỗi ${i.streak.count} ngày liền sẽ đứt vì hôm nay vượt mức chi mỗi ngày ${formatVND(goal!)}.` : `Hôm nay sẽ vượt mức chi mỗi ngày ${formatVND(goal!)}.`);
  else if (!fixed && goal !== null && todayAfter <= goal) parts.push('Chuỗi ngày vẫn giữ được.');
  if (realloc.suggestions[0]) parts.push(`Có thể lấy bù ${formatVND(realloc.suggestions[0].transferAmount)} từ ${realloc.suggestions[0].fromLabel}.`);

  return {
    amount: i.amount,
    category: i.category,
    label: i.label,
    limit,
    remainingBefore,
    remainingAfter,
    status,
    perDayBefore,
    perDayAfter,
    streak: { count: i.streak.count, dailyGoal: goal, todaySpent: i.streak.todaySpent, breaks, affected: !fixed },
    suggestions: realloc.suggestions,
    noSource: realloc.noSource,
    summary: parts.join(' '),
  };
}
