import { formatVND, isFixedCost, type CategoryKey, type WeekPlanDay, type WeekPlanResponse } from '@app/shared';
import { addDays, weekStartOf } from '../lib/time';
import { computeStreak, streakRecords, type StreakInput } from './streak';
import { matchVouchers } from './vouchers';

/**
 * Thử thách tuần (gộp thử thách tuần và streak theo họp UAT 30/11): mỗi ngày Thứ Hai → Chủ nhật có một mức chi linh
 * hoạt riêng, giữ được mức của ngày là thêm một ngày vào chuỗi. Mức ngày lấy từ cùng bộ máy streak (mục tiêu đã cá
 * nhân hoá theo hồ sơ); ngày có khoản chi sắp tới đã ghi ở màn Mô phỏng thì được cộng đúng khoản đó.
 * Phân bổ theo thứ trong tuần là việc của mô hình dự báo (Thắng): thay `dayShare` để cắm vào, mặc định chia đều.
 */
export interface PlannedExpense {
  date: string;
  amount: number;
  label: string;
}

export interface WeekPlanInput {
  streak: StreakInput;
  planned: PlannedExpense[];
}

/** Hệ số của một ngày so với ngày trung bình (1 = chia đều). Điểm cắm cho mô hình theo thứ trong tuần. */
export type DayShare = (date: string) => number;
const EVEN: DayShare = () => 1;

const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const dowOf = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** Tiền có thể bớt nếu trả bằng MoMo cho các khoản chi linh hoạt của một ngày (ước tính theo ưu đãi mẫu). */
function momoSavings(input: StreakInput, date: string): { amount: number; count: number } {
  let amount = 0;
  let count = 0;
  for (const t of input.txns) {
    if (t.date !== date || t.isIncome || isFixedCost(t.category)) continue;
    if (t.category !== 'food' && t.category !== 'shopping') continue;
    const [v] = matchVouchers({ category: t.category as CategoryKey, amount: t.amount, today: date, limit: 1 });
    if (v?.saving) {
      amount += v.saving;
      count++;
    }
  }
  return { amount, count };
}

export function buildWeekPlan({ streak: input, planned }: WeekPlanInput, dayShare: DayShare = EVEN): Omit<WeekPlanResponse, 'shopping'> {
  const today = input.today;
  const weekStart = weekStartOf(today);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const records = streakRecords(input, dates);
  const plannedOn = (d: string) => planned.filter((p) => p.date === d);

  const days: WeekPlanDay[] = records.map((r) => {
    const extra = plannedOn(r.date).reduce((s, p) => s + p.amount, 0);
    const goal = r.goal === null ? null : Math.round((r.goal * dayShare(r.date)) / 1000) * 1000;
    const budget = goal === null ? null : goal + extra;
    const spent = r.date <= today ? r.spent : 0;
    const status: WeekPlanDay['status'] =
      budget === null ? 'no_goal' : r.date > today ? 'future' : r.date === today ? 'today' : spent === 0 ? 'no_spend' : spent <= budget ? 'kept' : 'over';
    return { date: r.date, weekday: DOW[dowOf(r.date)]!, goal, planned: extra, budget, spent, status, planned_labels: plannedOn(r.date).map((p) => p.label) };
  });

  const s = computeStreak(input);
  const todayDay = days.find((d) => d.date === today)!;
  const yesterday = addDays(today, -1);
  const yRec = streakRecords(input, [yesterday])[0]!;
  const yPlanned = plannedOn(yesterday).reduce((sum, p) => sum + p.amount, 0);
  const yBudget = yRec.goal === null ? null : yRec.goal + yPlanned;
  const saved = momoSavings(input, yesterday);
  const passed = days.filter((d) => d.date <= today);

  return {
    week_start: weekStart,
    week_end: dates[6]!,
    today,
    days,
    target: days.reduce((sum, d) => sum + (d.budget ?? 0), 0),
    spent: passed.reduce((sum, d) => sum + d.spent, 0),
    kept_days: days.filter((d) => d.status === 'kept' || d.status === 'no_spend').length,
    over_days: days.filter((d) => d.status === 'over').length,
    streak: s.count,
    today_budget: todayDay.budget,
    today_left: todayDay.budget === null ? null : Math.max(0, todayDay.budget - todayDay.spent),
    report:
      yBudget === null
        ? null
        : {
            date: yesterday,
            budget: yBudget,
            spent: yRec.spent,
            kept: yRec.spent <= yBudget,
            momo_savings: saved.amount,
            momo_txns: saved.count,
            line:
              yRec.spent === 0
                ? 'Hôm qua bạn không chi khoản nào ngoài hóa đơn, chuỗi ngày vẫn giữ.'
                : yRec.spent <= yBudget
                  ? `Hôm qua bạn chi ${formatVND(yRec.spent)}, trong mức ${formatVND(yBudget)}: giữ được chuỗi.`
                  : `Hôm qua bạn chi ${formatVND(yRec.spent)}, quá mức ${formatVND(yBudget)} là ${formatVND(yRec.spent - yBudget)}.`,
          },
    planned: planned.filter((p) => p.date >= weekStart && p.date <= dates[6]!),
  };
}

