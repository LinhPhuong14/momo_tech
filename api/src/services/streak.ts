import { isFixedCost, STREAK_MILESTONES, type StreakDay, type StreakMilestone } from '@app/shared';
import type { BudgetRow, DailyGoal, TransactionRow } from '../data/types';
import { addDays, daysInMonth, monthOf } from '../lib/time';

/**
 * Streak (US-05, FLOW 6) tính lại từ giao dịch mỗi lần đọc, không cần cron 23:59 (Render free tier ngủ).
 * - Mục tiêu ngày = (tổng ngân sách tháng − chi cố định) / số ngày trong tháng, làm tròn 1.000đ; người dùng đặt riêng thì
 *   dùng mức đó từ ngày đặt trở đi. Chi cố định (Hóa đơn) không tính vào cả mục tiêu lẫn số đã chi, theo storyboard seed.
 * - Ngày đã qua: chi ≤ mục tiêu → +1; vượt → dừng; không chi → bỏ qua, không phạt (AC "Ngày không có giao dịch");
 *   tháng chưa có ngân sách → dừng.
 * - Hôm nay được cộng ngay khi đã chi mà vẫn trong mục tiêu; vượt thì không cộng, và từ mai streak về 0.
 */

/** Đếm lùi tối đa ~4 tháng. */
export const LOOKBACK_DAYS = 120;

export interface StreakInput {
  today: string;
  txns: TransactionRow[];
  /** Ngân sách theo tháng 'YYYY-MM' (các tháng trong khoảng đếm lùi). */
  budgets: Record<string, BudgetRow[]>;
  override: DailyGoal | null;
}

export interface StreakResult {
  /** Gồm cả hôm nay nếu hôm nay đã đạt. */
  count: number;
  /** Chỉ tính các ngày đã qua. */
  past: number;
  today: StreakDay;
}

export function autoGoal(budgets: BudgetRow[], month: string): number | null {
  const total = budgets.filter((b) => !isFixedCost(b.key) && (b.limit ?? 0) > 0).reduce((s, b) => s + (b.limit ?? 0), 0);
  if (total <= 0) return null;
  return Math.round(total / daysInMonth(month) / 1000) * 1000;
}

function spentByDay(txns: TransactionRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of txns) {
    if (t.isIncome || isFixedCost(t.category)) continue;
    m.set(t.date, (m.get(t.date) ?? 0) + t.amount);
  }
  return m;
}

function goalOn(date: string, input: StreakInput): number | null {
  if (input.override && date >= input.override.from) return input.override.amount;
  const month = monthOf(date);
  return autoGoal(input.budgets[month] ?? [], month);
}

function record(date: string, input: StreakInput, spent: Map<string, number>): StreakDay {
  const goal = goalOn(date, input);
  const s = spent.get(date) ?? 0;
  const status = goal === null ? 'no_goal' : s === 0 ? 'no_data' : s <= goal ? 'met' : 'missed';
  return { date, spent: s, goal, status };
}

export function computeStreak(input: StreakInput): StreakResult {
  const spent = spentByDay(input.txns);
  let past = 0;
  for (let i = 1; i <= LOOKBACK_DAYS; i++) {
    const r = record(addDays(input.today, -i), input, spent);
    if (r.status === 'met') past++;
    else if (r.status === 'missed' || r.status === 'no_goal') break;
  }
  const today = record(input.today, input, spent);
  return { past, count: past + (today.status === 'met' ? 1 : 0), today };
}

/** `days` ngày gần nhất, cũ → mới, ngày cuối là hôm nay (heatmap 30 ngày). */
export function streakHistory(input: StreakInput, days: number): StreakDay[] {
  const spent = spentByDay(input.txns);
  return Array.from({ length: days }, (_, i) => record(addDays(input.today, i - days + 1), input, spent));
}

/** Các tháng mà khoảng [today − LOOKBACK_DAYS, today] chạm tới. */
export function lookbackMonths(today: string): string[] {
  const months: string[] = [];
  for (let d = addDays(today, -LOOKBACK_DAYS); d <= today; d = addDays(d, 1)) {
    const m = monthOf(d);
    if (months.at(-1) !== m) months.push(m);
  }
  return months;
}

export function nextMilestone(count: number): StreakMilestone | null {
  return STREAK_MILESTONES.find((m) => m > count) ?? null;
}
