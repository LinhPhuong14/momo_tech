import {
  formatVND,
  isFixedCost,
  type CategoryBudgetView,
  type CategoryForecast,
  type CategoryKey,
  type DailyInsight,
  type InsightActionKind,
  type InsightKind,
  type PaceAlert,
  runSim,
} from '@app/shared';
import type { BudgetRow, TransactionRow } from '../data/types';
import { addDays, shortDate, weekdayOf, weekStartOf, WEEKDAY_VI, type Cycle } from '../lib/time';
import { buildSimModel } from './spendSim';

/**
 * Trợ lý chủ động trên Tổng quan: nhịp chi đầu kỳ, dự báo cuối kỳ, một nhận định mỗi ngày.
 * Tính lúc mở màn, không cron. Dự báo dùng mô phỏng nhịp chi của spendSim.ts; phần còn lại là luật thống kê đơn giản.
 * LLM chỉ viết lại câu (llm/insight.ts).
 */

/** Nhịp chi: chỉ cảnh báo trong nửa đầu kỳ, khi đã chi ≥ 25% ngân sách linh hoạt và gấp ≥ 1,5 lần tỉ lệ ngày đã qua. */
export const PACE_MAX_ELAPSED = 0.5;
export const PACE_MIN_SPENT = 0.25;
export const PACE_RATIO = 1.5;
/** Nhảy tuần: tăng ≥ 30% và ≥ 100.000đ so với cùng số ngày tuần trước. */
export const WEEK_JUMP_PCT = 0.3;
export const WEEK_JUMP_MIN = 100_000;

const floor1k = (v: number) => Math.floor(v / 1000) * 1000;
const round1k = (v: number) => Math.round(v / 1000) * 1000;

export interface PeriodState {
  /** Tổng hạn mức các danh mục linh hoạt (không tính Hóa đơn). */
  flexibleBudget: number;
  flexibleSpent: number;
  /** Phần còn lại của các danh mục linh hoạt chưa vượt (danh mục đã vượt không bù trừ). */
  flexibleRemaining: number;
  perDayLeft: number | null;
  daysLeft: number;
  dayIndex: number;
  days: number;
}

export function periodState(views: CategoryBudgetView[], today: string, cycle: Cycle): PeriodState {
  const flex = views.filter((v) => v.limit !== null && v.limit > 0 && !isFixedCost(v.key));
  const flexibleBudget = flex.reduce((s, v) => s + (v.limit ?? 0), 0);
  const flexibleSpent = flex.reduce((s, v) => s + v.spent, 0);
  const flexibleRemaining = flex.reduce((s, v) => s + Math.max(0, v.remaining ?? 0), 0);
  const key = cycle.of(today);
  const daysLeft = cycle.daysLeft(today);
  return {
    flexibleBudget,
    flexibleSpent,
    flexibleRemaining,
    perDayLeft: flexibleBudget > 0 ? floor1k(flexibleRemaining / daysLeft) : null,
    daysLeft,
    dayIndex: cycle.dayIndex(today),
    days: cycle.days(key),
  };
}

/** "Đã tiêu 45% ngân sách sau 5/30 ngày": báo sớm hơn mốc 90% của từng danh mục. */
export function paceAlert(p: PeriodState): PaceAlert | null {
  if (p.flexibleBudget <= 0) return null;
  const elapsed = p.dayIndex / p.days;
  const spentPct = p.flexibleSpent / p.flexibleBudget;
  if (elapsed > PACE_MAX_ELAPSED || spentPct < PACE_MIN_SPENT || spentPct < elapsed * PACE_RATIO) return null;
  const pct = Math.round(spentPct * 100);
  return {
    spentPct: Math.round(spentPct * 1000) / 1000,
    dayIndex: p.dayIndex,
    days: p.days,
    spent: p.flexibleSpent,
    budget: p.flexibleBudget,
    // Số mỗi ngày là "Mỗi ngày còn chi được" trên Tổng quan, thay cho "chi chậm lại một chút"
    message: `Mới qua ${p.dayIndex}/${p.days} ngày của tháng mà bạn đã dùng ${pct}% ngân sách. ${
      p.perDayLeft !== null && p.perDayLeft > 0
        ? `Để đủ tiền tới lần nhận lương sau, mỗi ngày còn lại chi không quá ${formatVND(p.perDayLeft)}.`
        : 'Ngân sách chi tiêu tháng này đã hết, khoản chi nào thêm cũng là vượt.'
    }`,
  };
}

export interface ForecastInput {
  userId: string;
  today: string;
  cycle: Cycle;
  /** Hạn mức của kỳ hiện tại. */
  budgets: BudgetRow[];
  /** Giao dịch từ (today − HISTORY_DAYS của spendSim) tới hôm nay: mô phỏng học nhịp chi từ đây. */
  txns: TransactionRow[];
  /** Danh mục của kỳ hiện tại như Tổng quan đang hiện (số đã chi, hạn mức). */
  views: CategoryBudgetView[];
}

/**
 * Dự báo từng danh mục tới cuối kỳ bằng chính mô phỏng của màn Mô phỏng (services/spendSim.ts), để Tổng quan, tool
 * forecast_month_end, chat và biểu đồ ra cùng một số: dự kiến = trung vị chi cuối kỳ; ngày chạm 90% / 100% = chỗ đường trung
 * vị cộng dồn cắt mốc. Hóa đơn & Tiện ích là chi cố định nên không dự báo; danh mục chưa đặt hạn mức cũng không.
 */
export function forecastCategories(i: ForecastInput): CategoryForecast[] {
  const sim = runSim(buildSimModel({ userId: i.userId, today: i.today, cycle: i.cycle, budgets: i.budgets, txns: i.txns, target: 'current' }));
  const remainingDays = i.cycle.daysLeft(i.today) - 1; // sau hôm nay
  const out: CategoryForecast[] = [];
  for (const v of i.views) {
    if (v.limit === null || v.limit <= 0 || isFixedCost(v.key)) continue;
    const projected = Math.max(v.spent, sim.categories.find((c) => c.key === v.key)?.projected ?? v.spent);
    const reach = sim.catReach[v.key];
    out.push({
      key: v.key,
      label: v.label,
      icon: v.icon,
      limit: v.limit,
      spent: v.spent,
      dailyRate: remainingDays > 0 ? round1k((projected - v.spent) / remainingDays) : 0,
      projected,
      overBy: Math.max(0, projected - v.limit),
      date90: reach ? reach.date90 : v.spent >= Math.ceil(v.limit * 0.9) ? i.today : null,
      date100: reach ? reach.date100 : v.spent > v.limit ? i.today : null,
    });
  }
  return out.sort((a, b) => b.overBy - a.overBy || (b.projected / b.limit) - (a.projected / a.limit));
}

interface Candidate {
  kind: InsightKind;
  score: number;
  text: string;
  category: CategoryKey | null;
  action: DailyInsight['action'];
  amounts: number[];
}

const act = (kind: InsightActionKind, label: string, category: CategoryKey | null = null) => ({ kind, label, category });

/** So chi từng danh mục từ thứ hai tới hôm nay với cùng số ngày của tuần trước. */
export function weekJump(views: CategoryBudgetView[], txns: TransactionRow[], today: string): Candidate | null {
  const ws = weekStartOf(today);
  const n = Math.round((Date.parse(today) - Date.parse(ws)) / 86_400_000) + 1;
  if (n < 2) return null; // thứ hai: chưa đủ dữ liệu tuần này
  const prevStart = addDays(ws, -7);
  const prevEnd = addDays(prevStart, n - 1);
  let best: Candidate | null = null;
  for (const v of views) {
    if (isFixedCost(v.key)) continue;
    const cur = txns.filter((t) => !t.isIncome && t.category === v.key && t.date >= ws && t.date <= today).reduce((s, t) => s + t.amount, 0);
    const prev = txns.filter((t) => !t.isIncome && t.category === v.key && t.date >= prevStart && t.date <= prevEnd).reduce((s, t) => s + t.amount, 0);
    if (prev <= 0 || cur - prev < WEEK_JUMP_MIN || (cur - prev) / prev < WEEK_JUMP_PCT) continue;
    const pct = Math.round(((cur - prev) / prev) * 100);
    const score = 50 + Math.min(30, pct / 5);
    if (best && best.score >= score) continue;
    best = {
      kind: 'week_jump',
      score,
      text: `${v.label} tuần này đã ${formatVND(cur)}, cao hơn ${pct}% so với cùng kỳ tuần trước (${formatVND(prev)}).`,
      category: v.key,
      action: act('transactions', 'Xem giao dịch', v.key),
      amounts: [cur, prev, cur - prev],
    };
  }
  return best;
}

/**
 * Ngày trong tuần hay vượt mục tiêu ngày: trong 4 tuần gần nhất (trước hôm nay), cùng một thứ vượt ≥ 3 lần.
 * `goalOf` trả mục tiêu streak của một ngày (null nếu không có).
 */
export function weekdayPattern(spentOn: (d: string) => number, goalOf: (d: string) => number | null, today: string): Candidate | null {
  let best: { wd: number; over: number; seen: number } | null = null;
  for (let wd = 0; wd < 7; wd++) {
    let over = 0;
    let seen = 0;
    for (let i = 1; i <= 28; i++) {
      const d = addDays(today, -i);
      if (weekdayOf(d) !== wd) continue;
      const g = goalOf(d);
      const s = spentOn(d);
      if (g === null || s === 0) continue;
      seen++;
      if (s > g) over++;
    }
    if (over >= 3 && (!best || over > best.over)) best = { wd, over, seen };
  }
  if (!best) return null;
  const name = WEEKDAY_VI[best.wd]!;
  const always = best.over === best.seen;
  return {
    kind: 'weekday_pattern',
    score: 45 + best.over * 5 + (weekdayOf(today) === best.wd ? 20 : 0),
    text: always
      ? `${name} nào trong 4 tuần qua bạn cũng vượt mức chi mỗi ngày (${best.over}/${best.seen} tuần). Hôm nay thử đặt trước một mức chi cho ${name.toLowerCase()} nhé.`
      : `Bạn hay vượt mức chi mỗi ngày vào ${name.toLowerCase()}: ${best.over} trong ${best.seen} tuần gần nhất.`,
    category: null,
    action: act('simulate', 'Tính thử'),
    amounts: [],
  };
}

export interface InsightInput {
  state: PeriodState;
  pace: PaceAlert | null;
  forecast: CategoryForecast[];
  views: CategoryBudgetView[];
  /** Giao dịch từ ít nhất 14 ngày trước tới hôm nay (cho so sánh tuần). */
  recentTxns: TransactionRow[];
  today: string;
  spentOn?: (d: string) => number;
  goalOf?: (d: string) => number | null;
}

/** Chọn một điều đáng chú ý nhất; luôn có kết quả khi đã đặt ngân sách. Trả kèm các số được phép nói (cho number guard). */
export function pickInsight(i: InsightInput): (Omit<DailyInsight, 'text' | 'source'> & { amounts: number[] }) | null {
  const cands: Candidate[] = [];
  const over = i.forecast.find((f) => f.overBy > 0 && f.spent <= f.limit);
  if (over && over.date100) {
    cands.push({
      kind: 'forecast_over',
      score: 70 + Math.min(25, (over.overBy / over.limit) * 100),
      text: `Theo dự báo của Ví, ${over.label} sẽ hết tiền vào ngày ${shortDate(over.date100)}.`,
      category: over.key,
      action: act('simulate', 'Tính thử', over.key),
      amounts: [round1k(over.overBy)],
    });
  }
  const alreadyOver = i.views.find((v) => v.limit !== null && !isFixedCost(v.key) && v.spent > v.limit);
  if (alreadyOver) {
    const excess = alreadyOver.spent - (alreadyOver.limit ?? 0);
    cands.push({
      kind: 'forecast_over',
      score: 85,
      text: `${alreadyOver.label} đã vượt ${formatVND(excess)}. Cân lại từ mục chi còn dư để giữ tổng ngân sách.`,
      category: alreadyOver.key,
      action: act('reallocate', 'Cân lại', alreadyOver.key),
      amounts: [excess],
    });
  }
  if (i.pace) {
    cands.push({ kind: 'pace', score: 80, text: i.pace.message, category: null, action: act('simulate', 'Tính thử'), amounts: [] });
  }
  const jump = weekJump(i.views, i.recentTxns, i.today);
  if (jump) cands.push(jump);
  if (i.spentOn && i.goalOf) {
    const wd = weekdayPattern(i.spentOn, i.goalOf, i.today);
    if (wd) cands.push(wd);
  }
  if (i.state.perDayLeft !== null) {
    const { daysLeft, perDayLeft } = i.state;
    cands.push({
      kind: 'per_day',
      score: daysLeft <= 7 ? 40 : 20,
      // Ngày cuối kỳ thì không nói "mỗi ngày" (UAT 30/11: câu nghe như "mỗi ngày trong một ngày")
      text:
        daysLeft <= 1
          ? `Hôm nay là ngày cuối tháng: bạn còn chi được tối đa ${formatVND(perDayLeft)} mà vẫn trong ngân sách.`
          : `Còn ${daysLeft} ngày nữa là hết tháng này. Mỗi ngày chi không quá ${formatVND(perDayLeft)} là vừa đủ.`,
      category: null,
      action: act('simulate', 'Tính thử'),
      amounts: [perDayLeft],
    });
  }
  if (cands.length === 0) return null;
  const best = cands.sort((a, b) => b.score - a.score)[0]!;
  return { kind: best.kind, fallback: best.text, category: best.category, action: best.action, amounts: best.amounts };
}
