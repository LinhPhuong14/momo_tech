import {
  isFixedCost,
  type CategoryKey,
  runSim,
  type SimModel,
  type SpendPatternSummary,
  type SpendSimResponse,
} from '@app/shared';
import type { BudgetRow, TransactionRow } from '../data/types';
import { addDays, weekdayOf, type Cycle } from '../lib/time';

/**
 * Mô phỏng chi tiêu tới cuối kỳ theo nhịp tiêu dùng của chính người dùng (không chia đều theo ngày).
 *
 * Cách làm (bootstrap theo ngày, Monte Carlo):
 * 1. Lịch sử: mỗi ngày trong cửa sổ HISTORY_DAYS trước hôm nay là một "hồ sơ ngày" gồm chi linh hoạt theo danh mục
 *    (kể cả ngày không chi gì). Hoá đơn & Tiện ích là chi cố định: không lấy mẫu mà đặt đúng ngày định kỳ.
 * 2. Mỗi ngày tới lấy ngẫu nhiên một hồ sơ ngày CÙNG THỨ và cùng giai đoạn (3 ngày đầu kỳ sau lương / còn lại);
 *    nhóm quá ít mẫu thì nới ra cùng loại ngày (cuối tuần / ngày thường). Nhờ vậy cuối tuần, ngày sau lương, ngày
 *    "lâu lâu mua sắm một lần" giữ đúng nhịp và độ dao động thật.
 * 3. Nhân hệ số xu hướng gần đây (chi 14 ngày gần nhất so với cả cửa sổ, kẹp 0,7..1,4, co về 1 một nửa).
 * 4. Lặp SIM_RUNS lần (shared/sim.ts) với seed cố định theo người dùng + ngày, lấy trung vị và khoảng 10–90%.
 * Lịch sử ít (dưới MIN_HISTORY_DAYS ngày có chi) thì dùng nhịp phổ biến: cuối tuần cao hơn, 3 ngày sau lương cao hơn,
 * quanh mức chi bình quân của kỳ này. Khi đó, trong EARLY_DAYS ngày đầu kỳ, mức bình quân lấy tối đa EARLY_RATE_CAP lần
 * nhịp kế hoạch và chia theo tỉ trọng hạn mức.
 *
 * Đây là mô hình dự báo duy nhất: màn Mô phỏng, dự báo trên Tổng quan (services/insights.ts), tool forecast_month_end và
 * câu trả lời dự phòng của chat đều chạy nó, nên cùng một câu hỏi ra cùng một số.
 */

export const HISTORY_DAYS = 120;
export const MIN_HISTORY_DAYS = 21;
/** Số ngày dữ liệu tối thiểu của kỳ để tin mức chi bình quân quan sát được khi lịch sử còn ít. */
export const EARLY_DAYS = 5;
/** Đầu kỳ, lịch sử ít: mức chi bình quân lấy tối đa chừng này lần nhịp kế hoạch (ngân sách linh hoạt / số ngày của kỳ). */
export const EARLY_RATE_CAP = 1.5;
const PAYDAY_PHASE_DAYS = 3;
const MIN_POOL = 3;
const TREND_WINDOW = 14;

/** Nhịp phổ biến khi chưa đủ lịch sử (0 = Chủ nhật): Thứ sáu, Thứ bảy, Chủ nhật cao hơn ngày thường. */
const DEFAULT_WEEKDAY_WEIGHT = [1.3, 0.85, 0.85, 0.9, 0.95, 1.15, 1.4];
const DEFAULT_PAYDAY_LIFT = 1.3;

export interface SpendSimInput {
  userId: string;
  today: string;
  cycle: Cycle;
  budgets: BudgetRow[];
  /** Giao dịch từ (today − HISTORY_DAYS) tới hôm nay. */
  txns: TransactionRow[];
  planned?: { amount: number; category: CategoryKey; date: string } | null;
  /** current: phần còn lại của kỳ này (mặc định); next: trọn kỳ sau (hữu ích khi kỳ này sắp hết). */
  target?: 'current' | 'next';
}

type Profile = Map<CategoryKey, number>;
interface HistDay {
  date: string;
  weekday: number;
  phase: 0 | 1; // 0: 3 ngày đầu kỳ, 1: còn lại
  total: number;
  byCat: Profile;
}

const round1k = (v: number) => Math.round(v / 1000) * 1000;
const isWeekend = (wd: number) => wd === 0 || wd === 6;

/** Seed cho mô phỏng: cùng người dùng, cùng ngày, cùng kỳ thì cùng kết quả. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);

function phaseOf(cycle: Cycle, date: string): 0 | 1 {
  return cycle.dayIndex(date) <= PAYDAY_PHASE_DAYS ? 0 : 1;
}

/** Hồ sơ từng ngày trong [from..to], kể cả ngày không chi. Chỉ chi linh hoạt. */
function dailyProfiles(txns: TransactionRow[], from: string, to: string, cycle: Cycle): HistDay[] {
  const byDate = new Map<string, Profile>();
  for (const t of txns) {
    if (t.isIncome || isFixedCost(t.category) || t.date < from || t.date > to) continue;
    const p = byDate.get(t.date) ?? new Map<CategoryKey, number>();
    p.set(t.category, (p.get(t.category) ?? 0) + t.amount);
    byDate.set(t.date, p);
  }
  const out: HistDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const byCat = byDate.get(d) ?? new Map<CategoryKey, number>();
    out.push({ date: d, weekday: weekdayOf(d), phase: phaseOf(cycle, d), total: [...byCat.values()].reduce((s, v) => s + v, 0), byCat });
  }
  return out;
}

/** Khoản định kỳ: chi cố định đã có ở kỳ liền trước kỳ `key` nhưng chưa có ở kỳ `key`, đặt đúng ngày tương ứng. */
function recurringBills(txns: TransactionRow[], cycle: Cycle, today: string, key: string, labels: Map<CategoryKey, string>) {
  const start = cycle.start(key);
  const end = cycle.end(key);
  const prevStart = cycle.start(cycle.of(addDays(start, -1)));
  const out: { label: string; category: CategoryKey; amount: number; date: string }[] = [];
  const thisCycle = txns.filter((t) => !t.isIncome && isFixedCost(t.category) && t.date >= start && t.date <= today);
  const prevCycle = txns.filter((t) => !t.isIncome && isFixedCost(t.category) && t.date >= prevStart && t.date < start);
  const paidThis = new Set(thisCycle.map((t) => `${t.category}|${t.merchant ?? ''}`));
  for (const t of prevCycle) {
    if (paidThis.has(`${t.category}|${t.merchant ?? ''}`)) continue;
    const offset = Math.round((Date.parse(t.date) - Date.parse(prevStart)) / 86_400_000);
    let date = addDays(start, offset);
    if (date > end) date = end;
    if (date <= today) date = addDays(today, 1) <= end ? addDays(today, 1) : end; // quá hạn mà chưa thấy: coi như sắp trả
    out.push({ label: t.merchant ?? labels.get(t.category) ?? t.category, category: t.category, amount: t.amount, date });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Chọn nhóm mẫu cho một ngày tương lai: cùng thứ + giai đoạn → cùng thứ → cùng loại ngày (cuối tuần / thường). */
function poolFor(hist: HistDay[], weekday: number, phase: 0 | 1): HistDay[] {
  const exact = hist.filter((h) => h.weekday === weekday && h.phase === phase);
  if (exact.length >= MIN_POOL) return exact;
  const sameDay = hist.filter((h) => h.weekday === weekday);
  if (sameDay.length >= MIN_POOL) return sameDay;
  return hist.filter((h) => isWeekend(h.weekday) === isWeekend(weekday));
}

function patternSummary(hist: HistDay[], useHistory: boolean, fallbackRate: number): Omit<SpendPatternSummary, 'recurring'> {
  if (!useHistory) {
    const avg = mean(DEFAULT_WEEKDAY_WEIGHT);
    return { weekendRatio: null, paydayLift: null, peakWeekday: null, weekdayAvg: DEFAULT_WEEKDAY_WEIGHT.map((w) => round1k((fallbackRate * w) / avg)) };
  }
  const weekdayAvg = [0, 1, 2, 3, 4, 5, 6].map((wd) => round1k(mean(hist.filter((h) => h.weekday === wd).map((h) => h.total))));
  const wkend = mean(hist.filter((h) => isWeekend(h.weekday)).map((h) => h.total));
  const wkday = mean(hist.filter((h) => !isWeekend(h.weekday)).map((h) => h.total));
  const early = hist.filter((h) => h.phase === 0).map((h) => h.total);
  const late = mean(hist.filter((h) => h.phase === 1).map((h) => h.total));
  const peak = weekdayAvg.reduce((best, v, i) => (v > weekdayAvg[best]! ? i : best), 0);
  return {
    weekendRatio: wkday > 0 ? Math.round((wkend / wkday) * 10) / 10 : null,
    paydayLift: early.length >= MIN_POOL && late > 0 ? Math.round((mean(early) / late) * 10) / 10 : null,
    peakWeekday: weekdayAvg[peak]! > 0 ? peak : null,
    weekdayAvg,
  };
}

/** Trung vị chi một ngày theo thứ (toàn bộ và theo danh mục) cho đường mốc "mức chi thường lệ". */
function medians(hist: HistDay[], useHistory: boolean, rate: number, shares: [string, number][], dw: (wd: number, phase: 0 | 1) => number) {
  const med = (xs: number[]) => {
    if (xs.length === 0) return 0;
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return round1k(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2);
  };
  const wds = [0, 1, 2, 3, 4, 5, 6];
  if (!useHistory) {
    return {
      medianByWeekday: wds.map((wd) => round1k(rate * dw(wd, 1))),
      medianByWeekdayCat: Object.fromEntries(shares.map(([k, sh]) => [k, wds.map((wd) => round1k(rate * dw(wd, 1) * sh))])),
    };
  }
  const keys = [...new Set(hist.flatMap((h) => [...h.byCat.keys()]))];
  return {
    medianByWeekday: wds.map((wd) => med(hist.filter((h) => h.weekday === wd).map((h) => h.total))),
    // Theo danh mục dùng TRUNG BÌNH, không phải trung vị: mục chi thưa (mua sắm, giải trí vài lần một tháng) có trung vị
    // theo thứ bằng 0, nên đường "mức chi thường lệ" của chúng nằm sát 0 dù các tháng trước có chi (Linh 02/12).
    medianByWeekdayCat: Object.fromEntries(
      keys.map((k) => [k, wds.map((wd) => round1k(mean(hist.filter((h) => h.weekday === wd).map((h) => h.byCat.get(k) ?? 0))))]),
    ),
  };
}

/** Dựng mô hình nhịp chi từ lịch sử (một lần); chạy mô phỏng bằng `runSim` (shared) ở API hoặc ngay trên web. */
export function buildSimModel(i: SpendSimInput): SimModel {
  const { cycle, today } = i;
  const curKey = cycle.of(today);
  const next = i.target === 'next';
  const key = next ? cycle.of(addDays(cycle.end(curKey), 1)) : curKey;
  const start = cycle.start(key);
  const end = cycle.end(key);
  const labels = new Map<CategoryKey, string>(i.budgets.map((b) => [b.key, b.label]));
  const flexBudgets = i.budgets.filter((b) => !isFixedCost(b.key) && b.limit !== null && b.limit > 0);
  const flexibleBudget = flexBudgets.length > 0 ? flexBudgets.reduce((s, b) => s + b.limit!, 0) : null;

  // Lịch sử: trước hôm nay (hôm nay còn đang chi dở).
  const hist = dailyProfiles(i.txns, addDays(today, -HISTORY_DAYS), addDays(today, -1), cycle);
  const firstSpend = hist.findIndex((h) => h.total > 0);
  const histUsed = firstSpend < 0 ? [] : hist.slice(firstSpend);
  const activeDays = histUsed.filter((h) => h.total > 0).length;
  const useHistory = activeDays >= MIN_HISTORY_DAYS;

  const curPast = dailyProfiles(i.txns, cycle.start(curKey), today, cycle);
  const past = next ? [] : curPast;

  let trend = 1;
  if (useHistory) {
    const recent = mean(histUsed.slice(-TREND_WINDOW).map((h) => h.total));
    const all = mean(histUsed.map((h) => h.total));
    if (all > 0) trend = 1 + (Math.min(1.4, Math.max(0.7, recent / all)) - 1) / 2;
  }

  // Nhịp phổ biến khi thiếu lịch sử: mức bình quân/ngày của kỳ hiện tại (hoặc ngân sách / số ngày).
  const curByCat = new Map<CategoryKey, number>();
  for (const d of curPast) for (const [k, v] of d.byCat) curByCat.set(k, (curByCat.get(k) ?? 0) + v);
  const curSpent = curPast.reduce((s, d) => s + d.total, 0);
  const planRate = flexibleBudget !== null ? flexibleBudget / cycle.days(key) : 0;
  // Đầu kỳ, một khoản lớn chia cho 1–2 ngày rồi nhân cho cả kỳ ra số phi lý (QC 01/12: 54,56 triệu cho hạn mức 2 triệu ở
  // ngày đầu kỳ). Khi đó mức bình quân lấy tối đa EARLY_RATE_CAP lần nhịp kế hoạch, chia theo tỉ trọng hạn mức; phần đã
  // chi vẫn tính đủ. Có lịch sử thì không cần: ngày tới lấy mẫu từ lịch sử, khoản hôm nay chỉ nằm trong phần đã chi.
  const early = !useHistory && flexibleBudget !== null && cycle.dayIndex(today) < EARLY_DAYS;
  const observedRate = curSpent > 0 ? curSpent / cycle.dayIndex(today) : planRate;
  const fallbackRate = early ? Math.min(observedRate, planRate * EARLY_RATE_CAP) : observedRate;
  const shares: [string, number][] = (() => {
    const src = curSpent > 0 && !early ? [...curByCat.entries()] : flexBudgets.map((b) => [b.key, b.limit!] as [CategoryKey, number]);
    const tot = src.reduce((s, [, v]) => s + v, 0);
    return tot > 0 ? src.map(([k, v]) => [k, v / tot] as [string, number]) : [];
  })();
  const defaultWeight = (wd: number, phase: 0 | 1) => (DEFAULT_WEEKDAY_WEIGHT[wd]! / mean(DEFAULT_WEEKDAY_WEIGHT)) * (phase === 0 ? DEFAULT_PAYDAY_LIFT : 1);

  const histIndex = new Map(histUsed.map((h, idx) => [h, idx]));
  const future: SimModel['future'] = [];
  for (let d = next ? start : addDays(today, 1); d <= end; d = addDays(d, 1)) {
    const wd = weekdayOf(d);
    const phase = phaseOf(cycle, d);
    const pool = useHistory ? poolFor(histUsed, wd, phase) : [];
    future.push({
      date: d,
      weekday: wd,
      phase,
      pool: pool.map((h) => histIndex.get(h)!),
      weight: useHistory ? Math.max(mean(pool.map((h) => h.total)), 1) : defaultWeight(wd, phase),
      dw: defaultWeight(wd, phase),
    });
  }
  const todayWeight = useHistory ? Math.max(mean(poolFor(histUsed, weekdayOf(today), phaseOf(cycle, today)).map((h) => h.total)), 1) : defaultWeight(weekdayOf(today), phaseOf(cycle, today));
  const toObj = (m: Map<CategoryKey, number>) => Object.fromEntries(m) as Record<string, number>;

  return {
    period: { start, end, today, daysLeft: next ? cycle.days(key) : cycle.daysLeft(today) },
    target: next ? 'next' : 'current',
    source: useHistory ? 'history' : 'default',
    historyDays: activeDays,
    seed: hash(`${i.userId}|${today}|${key}`),
    categories: i.budgets.map((b) => ({ key: b.key, label: b.label, icon: b.icon, limit: b.limit, fixed: isFixedCost(b.key), priority: b.priority })),
    past: past.map((d) => ({ date: d.date, weekday: d.weekday, byCat: toObj(d.byCat) })),
    future,
    hist: useHistory ? histUsed.map((h) => toObj(h.byCat)) : [],
    trend,
    fallback: { rate: fallbackRate, shares },
    today: next ? null : { weight: todayWeight, spent: past.at(-1)?.total ?? 0 },
    patterns: { ...patternSummary(histUsed, useHistory, fallbackRate), recurring: recurringBills(i.txns, cycle, today, key, labels) },
    ...medians(histUsed, useHistory, fallbackRate, shares, defaultWeight),
  };
}

export function simulatePeriod(i: SpendSimInput): SpendSimResponse {
  const model = buildSimModel(i);
  const planned = i.planned && !(i.planned.date < (model.future[0]?.date ?? '9999') || i.planned.date > model.period.end) ? [i.planned] : [];
  const {
    endBalance: _e,
    noSpendWeekdays: _n,
    plannedList: _p,
    goal: _g,
    savingsAmount: _sa,
    savingsPotentialPct: _sp,
    keepWithinProb: _k,
    catDays: _cd,
    catReach: _cr,
    benchmark: _b,
    catBenchmark: _cb,
    ...res
  } = runSim(model, { planned });
  return res;
}

/** 2.140.000 → "2,14tr"; 640.000 → "640k". */
function shortVND(v: number): string {
  if (v >= 1_000_000) return `${(Math.round(v / 10_000) / 100).toLocaleString('vi-VN')}tr`;
  return `${Math.round(v / 1000)}k`;
}

/** Số kỳ đã qua dùng để ước hạn mức kỳ tới. */
export const PROJECT_PERIODS = 3;
/** Hạn mức ước được giữ trong khoảng ±20% hạn mức đang đặt, để không lệch xa ý người dùng. */
const PROJECT_BAND = 0.2;

/**
 * Kỳ tới chưa đặt ngân sách: ước hạn mức từng danh mục linh hoạt theo chi thực tế của tối đa PROJECT_PERIODS kỳ đã qua
 * (trung vị, làm tròn 10.000đ, kẹp ±20% quanh hạn mức kỳ này). Chi cố định giữ nguyên. Không có kỳ nào đủ dữ liệu thì
 * giữ nguyên hạn mức kỳ này.
 */
export function projectBudgets(
  current: BudgetRow[],
  txns: TransactionRow[],
  cycle: Cycle,
  today: string,
  /** Ngày đầu của cửa sổ lịch sử đã tải: chỉ dùng kỳ nằm trọn trong cửa sổ. */
  historyFrom: string,
): { budgets: BudgetRow[]; note: string | null } {
  const curKey = cycle.of(today);
  const keys: string[] = [];
  let k = curKey;
  for (let i = 0; i < PROJECT_PERIODS; i++) {
    k = cycle.of(addDays(cycle.start(k), -1));
    keys.push(k);
  }
  // Kỳ nằm trọn trong cửa sổ và có ít nhất một khoản chi (tài khoản mới chưa có kỳ nào thì giữ nguyên).
  const usable = keys.filter((key) => cycle.start(key) >= historyFrom && txns.some((t) => !t.isIncome && t.date >= cycle.start(key) && t.date <= cycle.end(key)));
  if (usable.length === 0) return { budgets: current, note: null };
  const changed: string[] = [];
  const budgets = current.map((b) => {
    if (isFixedCost(b.key) || b.limit === null || b.limit <= 0) return b;
    const spends = usable
      .map((key) => txns.filter((t) => !t.isIncome && t.category === b.key && t.date >= cycle.start(key) && t.date <= cycle.end(key)).reduce((s, t) => s + t.amount, 0))
      .sort((a, z) => a - z);
    const mid = Math.floor(spends.length / 2);
    const med = spends.length % 2 ? spends[mid]! : (spends[mid - 1]! + spends[mid]!) / 2;
    const lo = b.limit * (1 - PROJECT_BAND);
    const hi = b.limit * (1 + PROJECT_BAND);
    const limit = Math.round(Math.min(hi, Math.max(lo, med)) / 10_000) * 10_000;
    if (limit !== b.limit) changed.push(`${b.label} ${limit > b.limit ? 'lên' : 'xuống'} ${shortVND(limit)}`);
    return { ...b, limit };
  });
  const n = usable.length;
  const note =
    changed.length > 0
      ? `Kỳ tới chưa đặt ngân sách, Ví ước theo chi thực tế ${n} kỳ gần nhất: ${changed.join(', ')}. Đặt ngân sách ở màn Ngân sách để dùng số của bạn.`
      : `Kỳ tới chưa đặt ngân sách, Ví dùng tạm ngân sách tháng này (khớp với chi thực tế ${n} kỳ gần nhất).`;
  return { budgets, note };
}
