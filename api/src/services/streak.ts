import { formatVND, isFixedCost, STREAK_LADDERS, type StreakDay, type StreakProfile } from '@app/shared';
import type { BudgetRow, DailyGoal, TransactionRow } from '../data/types';
import { addDays, CALENDAR, WEEKDAY_VI, weekdayOf, weekStartOf, type Cycle } from '../lib/time';

/**
 * Streak (US-05, FLOW 6) tính lại từ giao dịch mỗi lần đọc, không cần cron 23:59 (Render free tier ngủ).
 * - Mục tiêu gốc = (tổng ngân sách kỳ − chi cố định) / số ngày trong kỳ (kỳ theo ngày lương), làm tròn 1.000đ; người dùng đặt riêng thì
 *   dùng mức đó từ ngày đặt trở đi. Chi cố định (Hóa đơn) không tính vào cả mục tiêu lẫn số đã chi, theo storyboard seed.
 * - Ngày đã qua: chi ≤ mục tiêu → +1; vượt → dừng; không chi → bỏ qua, không phạt (AC "Ngày không có giao dịch");
 *   tháng chưa có ngân sách → dừng.
 * - Hôm nay được cộng ngay khi đã chi mà vẫn trong mục tiêu; vượt thì không cộng, và từ mai streak về 0.
 *
 * Mức gốc theo thói quen (Linh 02/12): không chia đều ngân sách cho mọi ngày. Ngân sách linh hoạt của kỳ chia theo hệ số của
 * từng thứ trong tuần, học từ chi tiêu 8 tuần trước tuần đó (ngày hay chi nhiều như cuối tuần được mức cao hơn, ngày ít chi
 * được mức thấp hơn); tổng các ngày trong kỳ vẫn bằng ngân sách. Chưa đủ dữ liệu thì chia đều như cũ. Xem `PATTERN_*`.
 *
 * Cá nhân hóa (theo tuần, bắt đầu thứ hai): kế hoạch của một tuần chỉ dựa vào dữ liệu TRƯỚC tuần đó, nên hồ sơ đổi tối đa
 * 1 lần/tuần và mục tiêu của các ngày đã qua không bị tính lại.
 * - Hồ sơ theo tỉ lệ ngày vượt mục tiêu gốc trong 30 ngày trước tuần (chỉ ngày có chi tiêu): xem STREAK_LADDERS.
 * - Hồ sơ recovering: mục tiêu được nới tới trung vị chi tiêu ngày, tối đa +20% mức gốc, trừ 5% cho mỗi mốc đã chạm
 *   vào đầu tuần, và không vượt phần ngân sách còn lại chia đều cho số ngày còn lại của tháng. Không bao giờ dưới mức gốc.
 */

/** Đếm lùi tối đa ~4 tháng. */
export const LOOKBACK_DAYS = 120;
export const PROFILE_WINDOW_DAYS = 30;
export const MIN_DATA_DAYS = 7;
export const STEADY_MAX_OVER_RATE = 0.1;
export const BUILDING_MAX_OVER_RATE = 0.35;
export const MAX_BONUS = 0.2;
export const TIGHTEN_STEP = 0.05;
/** Cửa sổ học thói quen theo thứ: 8 tuần trước tuần đang tính. */
export const PATTERN_WINDOW_DAYS = 56;
/** Cần ít nhất 3 tuần có chi tiêu trong cửa sổ (mỗi thứ ~3 mẫu) mới chia theo thói quen. */
export const PATTERN_MIN_DATA_DAYS = 21;
/** Hệ số mỗi thứ kẹp trong khoảng này so với trung bình (không ngày nào mức quá thấp hay quá cao). */
export const PATTERN_MIN_RATIO = 0.5;
export const PATTERN_MAX_RATIO = 1.8;
/** Kéo hệ số mỗi thứ về trung bình như thể có thêm chừng này ngày trung bình (ít mẫu thì gần chia đều). */
const PATTERN_PRIOR_DAYS = 4;
/**
 * Chênh lệch nhỏ giữa các thứ là nhiễu, không phải thói quen: thứ chênh nhiều nhất chưa tới mức này so với trung bình thì
 * chia đều (người chi đều mỗi ngày không bị mức ngày lên xuống ngẫu nhiên).
 */
export const PATTERN_MIN_SPREAD = 0.15;

export interface StreakInput {
  today: string;
  txns: TransactionRow[];
  /** Ngân sách theo tháng 'YYYY-MM' (các tháng trong khoảng đếm lùi). */
  budgets: Record<string, BudgetRow[]>;
  override: DailyGoal | null;
  /** Kỳ ngân sách theo ngày lương; thiếu = tháng dương lịch. */
  cycle?: Cycle;
}

export interface StreakPlan {
  weekStart: string;
  profile: StreakProfile;
  milestones: readonly number[];
  /** Tỉ lệ ngày vượt trong cửa sổ; null khi chưa đủ dữ liệu. */
  overRate: number | null;
  dataDays: number;
  /** Phần nới thêm so với mức gốc (0–MAX_BONUS). */
  bonus: number;
  /** Hệ số chi theo thứ (0 = Chủ nhật) học từ 8 tuần trước; null = chưa đủ dữ liệu, chia đều. */
  pattern: number[] | null;
}

export interface StreakResult {
  /** Mức gốc tự tính của hôm nay (theo thói quen, chưa nới, không theo mức tự đặt); null khi chưa có ngân sách. */
  base: number | null;
  /** Gồm cả hôm nay nếu hôm nay đã đạt. */
  count: number;
  /** Chỉ tính các ngày đã qua. */
  past: number;
  today: StreakDay;
  plan: StreakPlan;
}

export function autoGoal(budgets: BudgetRow[], month: string, cycle: Cycle = CALENDAR): number | null {
  const total = flexibleBudget(budgets);
  if (total <= 0) return null;
  return Math.round(total / cycle.days(month) / 1000) * 1000;
}

export function flexibleBudget(budgets: BudgetRow[]): number {
  return budgets.filter((b) => !isFixedCost(b.key) && (b.limit ?? 0) > 0).reduce((s, b) => s + (b.limit ?? 0), 0);
}

function spentByDay(txns: TransactionRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of txns) {
    if (t.isIncome || isFixedCost(t.category)) continue;
    m.set(t.date, (m.get(t.date) ?? 0) + t.amount);
  }
  return m;
}

/**
 * Hệ số chi theo thứ từ chi tiêu linh hoạt của [from, to): trung bình mỗi thứ (ngày không chi tính 0), ngày chi lớn bất
 * thường bị cắt ở mức 90% các ngày có chi để một món đồ lớn không đẩy cả thứ đó lên, kéo về trung bình rồi kẹp. Trung bình
 * các hệ số = 1. null khi chưa đủ ngày có chi.
 */
export function spendPattern(spent: Map<string, number>, from: string, to: string): number[] | null {
  const days: { wd: number; v: number }[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) days.push({ wd: weekdayOf(d), v: spent.get(d) ?? 0 });
  const nonzero = days.filter((x) => x.v > 0).map((x) => x.v).sort((a, b) => a - b);
  if (nonzero.length < PATTERN_MIN_DATA_DAYS) return null;
  const cap = nonzero[Math.floor((nonzero.length - 1) * 0.9)]!;
  const sum = Array(7).fill(0) as number[];
  const n = Array(7).fill(0) as number[];
  for (const x of days) {
    sum[x.wd]! += Math.min(x.v, cap);
    n[x.wd]! += 1;
  }
  const overall = sum.reduce((a, b) => a + b, 0) / Math.max(1, days.length);
  if (overall <= 0) return null;
  const raw = sum.map((s0, wd) => (s0 + PATTERN_PRIOR_DAYS * overall) / (n[wd]! + PATTERN_PRIOR_DAYS) / overall);
  const clamped = raw.map((r) => Math.min(PATTERN_MAX_RATIO, Math.max(PATTERN_MIN_RATIO, r)));
  const mean = clamped.reduce((a, b) => a + b, 0) / 7;
  if (clamped.every((r) => Math.abs(r / mean - 1) < PATTERN_MIN_SPREAD)) return null;
  // Chia lại cho trung bình rồi kẹp lần nữa: hệ số chỉ là tỉ lệ (mức ngày = ngân sách × hệ số / tổng hệ số), nên không cần trung bình đúng bằng 1
  return clamped.map((r) => Math.round(Math.min(PATTERN_MAX_RATIO, Math.max(PATTERN_MIN_RATIO, r / mean)) * 1000) / 1000);
}

const statusOf = (goal: number | null, spent: number): StreakDay['status'] =>
  goal === null ? 'no_goal' : spent === 0 ? 'no_data' : spent <= goal ? 'met' : 'missed';

export function profileOf(overRate: number | null): StreakProfile {
  if (overRate === null || (overRate > STEADY_MAX_OVER_RATE && overRate <= BUILDING_MAX_OVER_RATE)) return 'building';
  return overRate <= STEADY_MAX_OVER_RATE ? 'steady' : 'recovering';
}

/** Tính một lần cho mỗi lần đọc: mục tiêu gốc, kế hoạch theo tuần, mục tiêu đã cá nhân hóa. */
class StreakCalc {
  private spent: Map<string, number>;
  private plans = new Map<string, StreakPlan>();
  private patterns = new Map<string, number[] | null>();
  private weightSums = new Map<string, number>();
  private cycle: Cycle;
  constructor(private input: StreakInput) {
    this.spent = spentByDay(input.txns);
    this.cycle = input.cycle ?? CALENDAR;
  }

  spentOn(date: string): number {
    return this.spent.get(date) ?? 0;
  }

  overridden(date: string): boolean {
    return !!this.input.override && date >= this.input.override.from;
  }

  /** Hệ số theo thứ áp cho tuần bắt đầu `weekStart` (học từ 8 tuần trước đó). */
  pattern(weekStart: string): number[] | null {
    if (!this.patterns.has(weekStart)) this.patterns.set(weekStart, spendPattern(this.spent, addDays(weekStart, -PATTERN_WINDOW_DAYS), weekStart));
    return this.patterns.get(weekStart)!;
  }

  /** Tổng hệ số các ngày [from, kỳ kết thúc] theo hệ số của tuần `weekStart`. */
  private weightSum(from: string, end: string, weekStart: string, p: number[]): number {
    const key = `${from}|${end}|${weekStart}`;
    let w = this.weightSums.get(key);
    if (w === undefined) {
      w = 0;
      for (let d = from; d <= end; d = addDays(d, 1)) w += p[weekdayOf(d)]!;
      this.weightSums.set(key, w);
    }
    return w;
  }

  /** Phần của ngày `date` trong số tiền dành cho [from, cuối kỳ]: theo hệ số thói quen, hoặc chia đều. */
  share(amount: number, date: string, from: string): number {
    const end = this.cycle.end(this.cycle.of(date));
    const ws = weekStartOf(date);
    const p = this.pattern(ws);
    if (!p) return amount / this.cycle.daysLeft(from);
    return (amount * p[weekdayOf(date)]!) / this.weightSum(from, end, ws, p);
  }

  baseGoal(date: string): number | null {
    if (this.overridden(date)) return this.input.override!.amount;
    return this.autoBase(date);
  }

  /** Mức gốc tự tính (theo thói quen), bỏ qua mức người dùng tự đặt. */
  autoBase(date: string): number | null {
    const month = this.cycle.of(date);
    const flat = autoGoal(this.input.budgets[month] ?? [], month, this.cycle);
    if (flat === null) return null;
    return Math.round(this.share(flexibleBudget(this.input.budgets[month] ?? []), date, this.cycle.start(month)) / 1000) * 1000;
  }

  /** Streak đếm theo mục tiêu gốc, kết thúc ở `last` (dùng để siết mục tiêu, tránh đệ quy). */
  private baseStreakUntil(last: string): number {
    let n = 0;
    for (let i = 0; i < LOOKBACK_DAYS; i++) {
      const date = addDays(last, -i);
      const st = statusOf(this.baseGoal(date), this.spentOn(date));
      if (st === 'met') n++;
      else if (st === 'missed' || st === 'no_goal') break;
    }
    return n;
  }

  plan(weekStart: string): StreakPlan {
    const cached = this.plans.get(weekStart);
    if (cached) return cached;
    const data: { spent: number; missed: boolean }[] = [];
    for (let i = 1; i <= PROFILE_WINDOW_DAYS; i++) {
      const date = addDays(weekStart, -i);
      const st = statusOf(this.baseGoal(date), this.spentOn(date));
      if (st === 'met' || st === 'missed') data.push({ spent: this.spentOn(date), missed: st === 'missed' });
    }
    const overRate = data.length >= MIN_DATA_DAYS ? data.filter((d) => d.missed).length / data.length : null;
    const profile = profileOf(overRate);
    const milestones = STREAK_LADDERS[profile];
    let bonus = 0;
    const base = this.baseGoal(weekStart);
    if (profile === 'recovering' && base !== null && base > 0) {
      const sorted = data.map((d) => d.spent).sort((a, b) => a - b);
      const median = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
      const reached = milestones.filter((m) => m <= this.baseStreakUntil(addDays(weekStart, -1))).length;
      bonus = Math.max(0, Math.min(median / base - 1, MAX_BONUS) - TIGHTEN_STEP * reached);
    }
    const p: StreakPlan = { weekStart, profile, milestones, overRate, dataDays: data.length, bonus, pattern: this.pattern(weekStart) };
    this.plans.set(weekStart, p);
    return p;
  }

  /** Mục tiêu đã cá nhân hóa của một ngày (mục tiêu tự đặt thì không nới). */
  goal(date: string): number | null {
    const base = this.baseGoal(date);
    if (base === null || this.overridden(date)) return base;
    const { bonus } = this.plan(weekStartOf(date));
    if (bonus <= 0) return base;
    const relaxed = Math.round((base * (1 + bonus)) / 1000) * 1000;
    // Trần: phần ngân sách linh hoạt còn lại của tháng (tính tới đầu ngày), chia cho các ngày còn lại theo cùng hệ số thói quen.
    const month = this.cycle.of(date);
    let spentBefore = 0;
    for (let d = this.cycle.start(month); d < date; d = addDays(d, 1)) spentBefore += this.spentOn(d);
    const cap = Math.floor(this.share(flexibleBudget(this.input.budgets[month] ?? []) - spentBefore, date, date) / 1000) * 1000;
    return Math.max(base, Math.min(relaxed, cap));
  }

  record(date: string): StreakDay {
    const goal = this.goal(date);
    const spent = this.spentOn(date);
    return { date, spent, goal, status: statusOf(goal, spent) };
  }
}

export function computeStreak(input: StreakInput): StreakResult {
  const c = new StreakCalc(input);
  const base = c.autoBase(input.today);
  let past = 0;
  for (let i = 1; i <= LOOKBACK_DAYS; i++) {
    const r = c.record(addDays(input.today, -i));
    if (r.status === 'met') past++;
    else if (r.status === 'missed' || r.status === 'no_goal') break;
  }
  const today = c.record(input.today);
  return { base, past, count: past + (today.status === 'met' ? 1 : 0), today, plan: c.plan(weekStartOf(input.today)) };
}

/** `days` ngày gần nhất, cũ → mới, ngày cuối là hôm nay (heatmap 30 ngày). */
export function streakHistory(input: StreakInput, days: number): StreakDay[] {
  const c = new StreakCalc(input);
  return Array.from({ length: days }, (_, i) => c.record(addDays(input.today, i - days + 1)));
}

/** Bản ghi theo mục tiêu của từng ngày bất kỳ (kể cả ngày sau hôm nay: chưa chi, mục tiêu tính theo dữ liệu tới nay). */
export function streakRecords(input: StreakInput, dates: string[]): StreakDay[] {
  const c = new StreakCalc(input);
  return dates.map((d) => c.record(d));
}

/** Các tháng mà khoảng [today − LOOKBACK_DAYS − PROFILE_WINDOW_DAYS − 6, today] chạm tới. */
export function lookbackMonths(today: string, cycle: Cycle = CALENDAR): string[] {
  const months: string[] = [];
  for (let d = addDays(today, -lookbackDays()); d <= today; d = addDays(d, 1)) {
    const m = cycle.of(d);
    if (months.at(-1) !== m) months.push(m);
  }
  return months;
}

/** Số ngày dữ liệu cần đọc: đếm lùi + cửa sổ hồ sơ của tuần xa nhất. */
export function lookbackDays(): number {
  return LOOKBACK_DAYS + PROFILE_WINDOW_DAYS + 6;
}

export function nextMilestone(count: number, milestones: readonly number[]): number | null {
  return milestones.find((m) => m > count) ?? null;
}

/** Câu giải thích tất định; số liệu lấy từ kế hoạch, không qua LLM. */
export function planReason(plan: StreakPlan, goal: number | null, base: number | null, overridden: boolean): string {
  const ladder = plan.milestones.join(', ');
  // Số ngày vượt thật thay cho "hiếm khi", "gần đây bạn hay vượt" (THUAT_NGU: không dùng từ bất định)
  const over = plan.overRate === null ? '' : `${Math.round(plan.overRate * plan.dataDays)}/${plan.dataDays} ngày có chi gần nhất`;
  let why: string;
  if (plan.overRate === null) why = `Chưa đủ ${MIN_DATA_DAYS} ngày có chi tiêu để cá nhân hóa, Ví tạm dùng các mốc ${ladder} ngày.`;
  else if (plan.profile === 'steady') why = `Bạn vượt mức chi mỗi ngày ${over} nên các mốc được đặt xa hơn: ${ladder} ngày.`;
  else if (plan.profile === 'building') why = `Các mốc ${ladder} ngày giúp bạn xây thói quen từng bước.`;
  else why = `Bạn vượt mức chi mỗi ngày ${over} nên mốc đầu tiên chỉ ${plan.milestones[0]} ngày, để có chiến thắng sớm: ${ladder} ngày.`;
  if (!overridden && plan.pattern) {
    const hi = plan.pattern.indexOf(Math.max(...plan.pattern));
    const lo = plan.pattern.indexOf(Math.min(...plan.pattern));
    if (hi !== lo) {
      why += ` Mức chi mỗi ngày chia theo thói quen 8 tuần qua của bạn: ${WEEKDAY_VI[hi]} bạn hay chi nhiều nhất nên được mức cao nhất, ${WEEKDAY_VI[lo]} thấp nhất; cộng cả tháng vẫn bằng ngân sách.`;
    }
  }
  if (!overridden && goal !== null && base !== null && goal > base) {
    why += ` Tuần này mức chi mỗi ngày được nới thêm ${formatVND(goal - base)} và sẽ siết dần khi bạn chạm mốc.`;
  }
  return why;
}
