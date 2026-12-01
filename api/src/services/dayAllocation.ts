import { isFixedCost } from '@app/shared';
import type { Repo } from '../data/types';
import { addDays, shortDate, WEEKDAY_VI, weekdayOf, type Cycle } from '../lib/time';
import { datesOf, type TimeRange } from '../lib/timeRange';
import { lookbackDays, streakRecords, type StreakInput } from './streak';

/**
 * Phân bổ chi linh hoạt theo từng ngày của một khoảng bất kỳ (hôm qua, thứ Bảy này, tuần sau…), cùng bộ máy với Thử
 * thách tuần (mức ngày cá nhân hoá của streak) nên trợ lý và màn Thử thách nói cùng một con số. Không tính Hóa đơn.
 */

/**
 * Dữ liệu streak đủ để tính mức của mọi ngày trong [earliest, hôm nay] và các ngày sau hôm nay: giao dịch từ trước
 * `earliest` một cửa sổ đếm lùi, ngân sách của mọi kỳ chạm tới (kể cả kỳ của ngày xa nhất phía trước).
 */
export async function loadStreakInput(repo: Repo, userId: string, today: string, cycle: Cycle, range?: Pick<TimeRange, 'from' | 'to'>): Promise<StreakInput> {
  const first = range && range.from < today ? range.from : today;
  const last = range && range.to > today ? range.to : today;
  const start = addDays(first, -lookbackDays());
  const months: string[] = [];
  for (let k = cycle.of(start); ; ) {
    months.push(k);
    if (k >= cycle.of(last)) break;
    k = cycle.of(addDays(cycle.end(k), 1));
  }
  const [txns, override, ...budgets] = await Promise.all([
    repo.listTransactions(userId, start, today),
    repo.getDailyGoal(userId),
    ...months.map((m) => repo.listBudgets(userId, m)),
  ]);
  return { today, txns, override, cycle, budgets: Object.fromEntries(months.map((m, i) => [m, budgets[i] ?? []])) };
}

export type AllocationStatus = 'kept' | 'no_spend' | 'over' | 'today' | 'future' | 'no_goal';

export interface DayAllocation {
  date: string;
  /** "Thứ bảy 05/12" */
  label: string;
  /** Mức chi linh hoạt của ngày; null khi kỳ của ngày đó chưa có ngân sách. */
  goal: number | null;
  /** Đã chi (linh hoạt); null với ngày sau hôm nay. */
  spent: number | null;
  status: AllocationStatus;
}

export interface Allocation {
  days: DayAllocation[];
  /** Tổng mức của các ngày có ngân sách. */
  totalGoal: number;
  /** Đã chi trong các ngày đã qua và hôm nay. */
  spent: number;
  /** Tổng mức của hôm nay và các ngày phía trước trong khoảng. */
  upcomingGoal: number;
  /** Hôm nay còn chi được (mức hôm nay trừ đã chi), có thể âm; null khi hôm nay không thuộc khoảng hoặc chưa có mức. */
  todayLeft: number | null;
  /** Số ngày trong khoảng chưa có ngân sách (thường là ngày thuộc kỳ sau). */
  noGoalDays: number;
}

export function allocate(input: StreakInput, r: Pick<TimeRange, 'from' | 'to'>): Allocation {
  const today = input.today;
  const records = streakRecords(input, datesOf(r));
  const days: DayAllocation[] = records.map((rec) => {
    const future = rec.date > today;
    const status: AllocationStatus =
      rec.goal === null ? 'no_goal' : future ? 'future' : rec.date === today ? 'today' : rec.spent === 0 ? 'no_spend' : rec.spent <= rec.goal ? 'kept' : 'over';
    return { date: rec.date, label: `${WEEKDAY_VI[weekdayOf(rec.date)]} ${shortDate(rec.date)}`, goal: rec.goal, spent: future ? null : rec.spent, status };
  });
  const sum = (xs: (number | null)[]) => xs.reduce<number>((s, v) => s + (v ?? 0), 0);
  const t = days.find((d) => d.date === today);
  return {
    days,
    totalGoal: sum(days.map((d) => d.goal)),
    spent: sum(days.map((d) => d.spent)),
    upcomingGoal: sum(days.filter((d) => d.date >= today).map((d) => d.goal)),
    todayLeft: t && t.goal !== null ? t.goal - (t.spent ?? 0) : null,
    noGoalDays: days.filter((d) => d.goal === null).length,
  };
}

/** Chi tiêu (không tính thu) trong khoảng, chia theo danh mục, kèm phần rơi vào kỳ ngân sách trước (QC 01/12, AG-009). */
export async function spendingIn(
  repo: Repo,
  userId: string,
  r: Pick<TimeRange, 'from' | 'to'>,
  periodStart: string,
  category: string | null = null,
): Promise<{ total: number; count: number; byCategory: [string, number][]; beforePeriod: number; fixed: number }> {
  const txns = (await repo.listTransactions(userId, r.from, r.to)).filter((t) => !t.isIncome && (!category || t.category === category));
  const by = new Map<string, number>();
  let beforePeriod = 0;
  let fixed = 0;
  for (const t of txns) {
    by.set(t.category, (by.get(t.category) ?? 0) + t.amount);
    if (t.date < periodStart) beforePeriod += t.amount;
    if (isFixedCost(t.category)) fixed += t.amount;
  }
  const byCategory = [...by.entries()].sort((a, b) => b[1] - a[1]);
  return { total: byCategory.reduce((s, [, v]) => s + v, 0), count: txns.length, byCategory, beforePeriod, fixed };
}
