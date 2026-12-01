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
} from '@app/shared';
import type { TransactionRow } from '../data/types';
import { addDays, shortDate, weekdayOf, weekStartOf, WEEKDAY_VI, type Cycle } from '../lib/time';

/**
 * Trợ lý chủ động trên Tổng quan: nhịp chi đầu kỳ, dự báo cuối kỳ, một nhận định mỗi ngày.
 * Toàn bộ là luật thống kê đơn giản, tính lúc mở màn (không cron, không mô hình). LLM chỉ viết lại câu (llm/insight.ts).
 */

export const FORECAST_WINDOW_DAYS = 7;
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
    message: `Mới qua ${p.dayIndex}/${p.days} ngày của kỳ lương mà bạn đã dùng ${pct}% ngân sách. Chi chậm lại một chút để đủ tiền tới lần nhận lương sau.`,
  };
}

/** Chi theo ngày của một danh mục (không tính thu nhập). */
function dailyOf(txns: TransactionRow[], key: CategoryKey): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of txns) if (!t.isIncome && t.category === key) m.set(t.date, (m.get(t.date) ?? 0) + t.amount);
  return m;
}

/**
 * Dự báo từng danh mục tới cuối kỳ: tốc độ = tổng chi 7 ngày gần nhất (tính cả hôm nay, không lùi quá đầu kỳ) / số ngày.
 * Hóa đơn & Tiện ích là chi cố định nên không ngoại suy. `txns` là giao dịch của kỳ hiện tại tới hôm nay.
 */
/** Số ngày dữ liệu tối thiểu để tin nhịp chi quan sát được. */
const EARLY_DAYS = 5;

export function forecastCategories(views: CategoryBudgetView[], txns: TransactionRow[], today: string, cycle: Cycle): CategoryForecast[] {
  const key = cycle.of(today);
  const start = cycle.start(key);
  const end = cycle.end(key);
  const windowStart = addDays(today, -(FORECAST_WINDOW_DAYS - 1)) < start ? start : addDays(today, -(FORECAST_WINDOW_DAYS - 1));
  const windowDays = cycle.dayIndex(today) - cycle.dayIndex(windowStart) + 1;
  const remainingDays = cycle.daysLeft(today) - 1; // sau hôm nay
  const out: CategoryForecast[] = [];
  for (const v of views) {
    if (v.limit === null || v.limit <= 0 || isFixedCost(v.key)) continue;
    const daily = dailyOf(txns, v.key);
    let recent = 0;
    for (let d = windowStart; d <= today; d = addDays(d, 1)) recent += daily.get(d) ?? 0;
    const observed = round1k(recent / windowDays);
    // Dưới 5 ngày dữ liệu, một khoản lớn hôm nay nhân cho cả kỳ ra số phi lý (QC 01/12: 54,56 triệu cho hạn mức 2 triệu ở
    // ngày đầu kỳ). Khi đó nhịp lấy tối đa 1,5 lần nhịp kế hoạch (hạn mức / số ngày của kỳ); phần đã chi vẫn tính đủ.
    const rate = windowDays < EARLY_DAYS ? Math.min(observed, round1k((v.limit / cycle.days(key)) * 1.5)) : observed;
    const projected = v.spent + rate * remainingDays;
    const reach = (target: number): string | null => {
      if (v.spent >= target) return today;
      if (rate <= 0) return null;
      const d = addDays(today, Math.ceil((target - v.spent) / rate));
      return d <= end ? d : null;
    };
    out.push({
      key: v.key,
      label: v.label,
      icon: v.icon,
      limit: v.limit,
      spent: v.spent,
      dailyRate: rate,
      projected,
      overBy: Math.max(0, projected - v.limit),
      date90: reach(Math.ceil(v.limit * 0.9)),
      date100: reach(v.limit + 1),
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
      ? `${name} nào gần đây bạn cũng vượt mục tiêu ngày (${best.over}/${best.seen} tuần). Hôm nay thử đặt trước một mức chi cho ${name.toLowerCase()} nhé.`
      : `Bạn hay vượt mục tiêu ngày vào ${name.toLowerCase()}: ${best.over} trong ${best.seen} tuần gần nhất.`,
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
      text: `Nếu cứ chi như mấy ngày qua, ${over.label} sẽ hết tiền vào ngày ${shortDate(over.date100)}.`,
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
      text: `${alreadyOver.label} đã vượt ${formatVND(excess)}. Cân lại từ danh mục còn dư để giữ tổng ngân sách.`,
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
          ? `Hôm nay là ngày cuối kỳ: bạn còn chi được tối đa ${formatVND(perDayLeft)} mà vẫn trong ngân sách.`
          : `Còn ${daysLeft} ngày nữa là hết kỳ lương này. Mỗi ngày chi không quá ${formatVND(perDayLeft)} là vừa đủ.`,
      category: null,
      action: act('simulate', 'Tính thử'),
      amounts: [perDayLeft],
    });
  }
  if (cands.length === 0) return null;
  const best = cands.sort((a, b) => b.score - a.score)[0]!;
  return { kind: best.kind, fallback: best.text, category: best.category, action: best.action, amounts: best.amounts };
}
