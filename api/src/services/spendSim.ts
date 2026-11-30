import {
  formatVND,
  isFixedCost,
  type CategoryKey,
  type SpendPatternSummary,
  type SpendSimCategory,
  type SpendSimDay,
  type SpendSimResponse,
} from '@app/shared';
import type { BudgetRow, TransactionRow } from '../data/types';
import { addDays, WEEKDAY_VI, weekdayOf, type Cycle } from '../lib/time';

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
 * 4. Lặp RUNS lần với seed cố định theo người dùng + ngày, lấy trung vị và khoảng 10–90%.
 * Lịch sử ít (dưới MIN_HISTORY_DAYS ngày có chi) thì dùng nhịp phổ biến: cuối tuần cao hơn, 3 ngày sau lương cao hơn,
 * quanh mức chi bình quân của kỳ này.
 */

export const HISTORY_DAYS = 120;
export const MIN_HISTORY_DAYS = 21;
export const RUNS = 400;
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

/** PRNG có seed (mulberry32) để kết quả lặp lại được trong cùng ngày. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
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

export function simulatePeriod(i: SpendSimInput): SpendSimResponse {
  const { cycle, today } = i;
  const curKey = cycle.of(today);
  const next = i.target === 'next';
  const key = next ? cycle.of(addDays(cycle.end(curKey), 1)) : curKey;
  const start = cycle.start(key);
  const end = cycle.end(key);
  const labels = new Map<CategoryKey, string>(i.budgets.map((b) => [b.key, b.label]));
  const icons = new Map<CategoryKey, string>(i.budgets.map((b) => [b.key, b.icon]));
  const flexBudgets = i.budgets.filter((b) => !isFixedCost(b.key) && b.limit !== null && b.limit > 0);
  const flexibleBudget = flexBudgets.length > 0 ? flexBudgets.reduce((s, b) => s + b.limit!, 0) : null;

  // Lịch sử: trước hôm nay (hôm nay còn đang chi dở). Kỳ này đã qua tính như thực tế.
  const histFrom = addDays(today, -HISTORY_DAYS);
  const hist = dailyProfiles(i.txns, histFrom, addDays(today, -1), cycle);
  const firstSpend = hist.findIndex((h) => h.total > 0);
  const histUsed = firstSpend < 0 ? [] : hist.slice(firstSpend);
  const activeDays = histUsed.filter((h) => h.total > 0).length;
  const useHistory = activeDays >= MIN_HISTORY_DAYS;

  const curPast = dailyProfiles(i.txns, cycle.start(curKey), today, cycle);
  const past = next ? [] : curPast;
  const spentByCat = new Map<CategoryKey, number>();
  for (const d of past) for (const [k, v] of d.byCat) spentByCat.set(k, (spentByCat.get(k) ?? 0) + v);
  const spentSoFar = past.reduce((s, d) => s + d.total, 0);

  // Xu hướng gần đây so với cả cửa sổ.
  let trend = 1;
  if (useHistory) {
    const recent = mean(histUsed.slice(-TREND_WINDOW).map((h) => h.total));
    const all = mean(histUsed.map((h) => h.total));
    if (all > 0) trend = 1 + (Math.min(1.4, Math.max(0.7, recent / all)) - 1) / 2;
  }

  // Ngày tương lai: từ ngày mai tới cuối kỳ. Hôm nay đã có thực tế, phần còn lại của hôm nay bỏ qua cho đơn giản.
  const future: { date: string; weekday: number; phase: 0 | 1 }[] = [];
  for (let d = next ? start : addDays(today, 1); d <= end; d = addDays(d, 1)) future.push({ date: d, weekday: weekdayOf(d), phase: phaseOf(cycle, d) });

  // Nhịp phổ biến khi thiếu lịch sử: mức bình quân/ngày của kỳ này (hoặc ngân sách / số ngày), nhân trọng số thứ & sau lương.
  // Kỳ tới cũng lấy mức của kỳ hiện tại làm gốc.
  const curByCat = new Map<CategoryKey, number>();
  for (const d of curPast) for (const [k, v] of d.byCat) curByCat.set(k, (curByCat.get(k) ?? 0) + v);
  const curSpent = curPast.reduce((s, d) => s + d.total, 0);
  const fallbackRate = curSpent > 0 ? curSpent / cycle.dayIndex(today) : flexibleBudget !== null ? flexibleBudget / cycle.days(key) : 0;
  const catShare: [CategoryKey, number][] = (() => {
    const src = curSpent > 0 ? [...curByCat.entries()] : flexBudgets.map((b) => [b.key, b.limit!] as [CategoryKey, number]);
    const tot = src.reduce((s, [, v]) => s + v, 0);
    return tot > 0 ? src.map(([k, v]) => [k, v / tot] as [CategoryKey, number]) : [];
  })();
  const defaultWeight = (wd: number, phase: 0 | 1) => {
    const w = DEFAULT_WEEKDAY_WEIGHT[wd]! / mean(DEFAULT_WEEKDAY_WEIGHT);
    return w * (phase === 0 ? DEFAULT_PAYDAY_LIFT : 1);
  };

  const pools = future.map((f) => (useHistory ? poolFor(histUsed, f.weekday, f.phase) : []));
  const plannedOn = i.planned && future.length > 0 && i.planned.date >= future[0]!.date && i.planned.date <= end ? i.planned : null;
  const random = rng(hash(`${i.userId}|${today}|${key}|${plannedOn ? `${plannedOn.amount}${plannedOn.category}${plannedOn.date}` : ''}`));

  const runs = RUNS;
  const dayTotals: number[][] = future.map(() => []);
  const cumTotals: number[][] = future.map(() => []);
  const endByCat = new Map<CategoryKey, number[]>();
  const endTotals: number[] = [];
  const crossIdx: number[] = [];
  for (let r = 0; r < runs; r++) {
    let cum = spentSoFar;
    const cat = new Map(spentByCat);
    let crossed = flexibleBudget !== null && cum > flexibleBudget ? -1 : null;
    future.forEach((f, idx) => {
      let dayTotal = 0;
      if (useHistory) {
        const pool = pools[idx]!;
        const pick = pool[Math.floor(random() * pool.length)]!;
        for (const [k, v] of pick.byCat) {
          const amt = round1k(v * trend);
          cat.set(k, (cat.get(k) ?? 0) + amt);
          dayTotal += amt;
        }
      } else if (fallbackRate > 0) {
        // Nhiễu nhân lognormal-ish quanh mức kỳ vọng; ~25% ngày không chi.
        const expected = fallbackRate * defaultWeight(f.weekday, f.phase);
        const spend = random() < 0.25 ? 0 : (expected * (0.4 + random() * 1.2)) / 0.75;
        for (const [k, share] of catShare) {
          const amt = round1k(spend * share);
          cat.set(k, (cat.get(k) ?? 0) + amt);
          dayTotal += amt;
        }
      }
      if (plannedOn && plannedOn.date === f.date && !isFixedCost(plannedOn.category)) {
        cat.set(plannedOn.category, (cat.get(plannedOn.category) ?? 0) + plannedOn.amount);
        dayTotal += plannedOn.amount;
      }
      cum += dayTotal;
      dayTotals[idx]!.push(dayTotal);
      cumTotals[idx]!.push(cum);
      if (crossed === null && flexibleBudget !== null && cum > flexibleBudget) crossed = idx;
    });
    endTotals.push(cum);
    for (const [k, v] of cat) {
      const arr = endByCat.get(k) ?? [];
      arr.push(v);
      endByCat.set(k, arr);
    }
    if (crossed !== null) crossIdx.push(crossed);
  }
  // Danh mục không xuất hiện trong một số lần chạy: bù số đã chi để mảng đủ `runs` phần tử.
  for (const [k, arr] of endByCat) while (arr.length < runs) arr.push(spentByCat.get(k) ?? 0);

  const sortNum = (xs: number[]) => [...xs].sort((a, b) => a - b);
  const bills = recurringBills(i.txns, cycle, today, key, labels);
  const billOn = (date: string) => bills.filter((b) => b.date === date).reduce((s, b) => s + b.amount, 0);

  // Mức nên chi từng ngày tới: phần ngân sách linh hoạt còn lại chia theo trung bình mô phỏng của từng ngày (nhịp chi),
  // không chia đều. Khoản dự định chi được trừ trước.
  const plannedAmt = plannedOn && !isFixedCost(plannedOn.category) ? plannedOn.amount : 0;
  const remainingFlex = flexibleBudget === null ? null : Math.max(0, flexibleBudget - spentSoFar - plannedAmt);
  const weights = future.map((f, idx) => {
    const base = useHistory ? mean(pools[idx]!.map((h) => h.total)) : defaultWeight(f.weekday, f.phase);
    return Math.max(base, 1);
  });
  const wSum = weights.reduce((s, w) => s + w, 0);
  const allowanceOf = (idx: number) => (remainingFlex === null || wSum === 0 ? null : Math.floor((remainingFlex * weights[idx]!) / wSum / 1000) * 1000);

  const days: SpendSimDay[] = [];
  let cumPast = 0;
  for (const d of past) {
    cumPast += d.total;
    days.push({ date: d.date, weekday: d.weekday, actual: d.total, expected: d.total, low: d.total, high: d.total, cumExpected: cumPast, cumLow: cumPast, cumHigh: cumPast, bills: 0, planned: 0, allowance: null });
  }
  future.forEach((f, idx) => {
    const ds = sortNum(dayTotals[idx]!);
    const cs = sortNum(cumTotals[idx]!);
    days.push({
      date: f.date,
      weekday: f.weekday,
      actual: null,
      expected: round1k(quantile(ds, 0.5)),
      low: round1k(quantile(ds, 0.1)),
      high: round1k(quantile(ds, 0.9)),
      cumExpected: round1k(quantile(cs, 0.5)),
      cumLow: round1k(quantile(cs, 0.1)),
      cumHigh: round1k(quantile(cs, 0.9)),
      bills: billOn(f.date),
      planned: plannedOn && plannedOn.date === f.date ? plannedOn.amount : 0,
      allowance: allowanceOf(idx),
    });
  });

  const endSorted = sortNum(endTotals);
  const projected = round1k(quantile(endSorted, 0.5));
  const overProb = flexibleBudget === null ? null : Math.round((endTotals.filter((v) => v > flexibleBudget).length / runs) * 100) / 100;
  let overDate: string | null = null;
  if (flexibleBudget !== null && crossIdx.length * 2 >= runs) {
    const idx = sortNum(crossIdx)[Math.floor(crossIdx.length / 2)]!;
    overDate = idx < 0 ? today : future[idx]!.date;
  }

  const catKeys = new Set<CategoryKey>([...flexBudgets.map((b) => b.key), ...endByCat.keys()]);
  const categories: SpendSimCategory[] = [...catKeys]
    .filter((k) => !isFixedCost(k))
    .map((k) => {
      const arr = sortNum(endByCat.get(k) ?? new Array(runs).fill(spentByCat.get(k) ?? 0));
      const limit = i.budgets.find((b) => b.key === k)?.limit ?? null;
      return {
        key: k,
        label: labels.get(k) ?? k,
        icon: icons.get(k) ?? 'tag',
        limit,
        spent: spentByCat.get(k) ?? 0,
        projected: round1k(quantile(arr, 0.5)),
        low: round1k(quantile(arr, 0.1)),
        high: round1k(quantile(arr, 0.9)),
        overProb: limit === null || limit <= 0 ? null : Math.round((arr.filter((v) => v > limit).length / runs) * 100) / 100,
      };
    })
    .sort((a, b) => (b.overProb ?? -1) - (a.overProb ?? -1) || b.projected - a.projected);

  const patterns: SpendPatternSummary = { ...patternSummary(histUsed, useHistory, fallbackRate), recurring: bills };

  // "Hôm nay": phần còn lại của hôm nay chưa mô phỏng, dùng mức của một ngày cùng thứ.
  const todayAllowance = (() => {
    if (remainingFlex === null || next) return null;
    const wd = weekdayOf(today);
    const w = useHistory ? Math.max(mean(poolFor(histUsed, wd, phaseOf(cycle, today)).map((h) => h.total)), 1) : defaultWeight(wd, phaseOf(cycle, today));
    const todaySpent = past.at(-1)?.total ?? 0;
    const share = Math.floor((remainingFlex + todaySpent) * (w / (wSum + w)) / 1000) * 1000;
    return Math.max(0, share - todaySpent);
  })();

  const planned = plannedOn ? { amount: plannedOn.amount, category: plannedOn.category, label: labels.get(plannedOn.category) ?? plannedOn.category, date: plannedOn.date } : null;

  const highlights: string[] = [];
  if (patterns.weekendRatio !== null && patterns.weekendRatio >= 1.2) highlights.push(`Một ngày cuối tuần bạn thường chi gấp ${String(patterns.weekendRatio).replace('.', ',')} lần ngày thường.`);
  else if (patterns.weekendRatio !== null && patterns.weekendRatio <= 0.8) highlights.push('Bạn chi cuối tuần ít hơn ngày thường.');
  if (patterns.paydayLift !== null && patterns.paydayLift >= 1.2) highlights.push(`3 ngày đầu kỳ (sau lương) bạn chi gấp ${String(patterns.paydayLift).replace('.', ',')} lần các ngày còn lại.`);
  if (patterns.peakWeekday !== null) highlights.push(`${WEEKDAY_VI[patterns.peakWeekday]} là ngày bạn chi nhiều nhất, trung bình ${formatVND(patterns.weekdayAvg[patterns.peakWeekday]!)}.`);
  const nextBill = bills[0];
  if (nextBill) highlights.push(`Khoản định kỳ sắp tới: ${nextBill.label} ${formatVND(nextBill.amount)} ngày ${nextBill.date.slice(8, 10)}/${nextBill.date.slice(5, 7)}.`);
  if (!useHistory) highlights.push('Lịch sử chi còn ít nên Ví dùng nhịp chi phổ biến: cuối tuần và vài ngày sau lương chi nhiều hơn.');

  const parts: string[] = [];
  if (flexibleBudget === null) parts.push(`Theo nhịp chi hiện tại, tới cuối kỳ bạn sẽ chi khoảng ${formatVND(projected)}.`);
  else if (overProb !== null && overProb >= 0.5)
    parts.push(`Theo nhịp chi hiện tại, khả năng vượt ngân sách là ${Math.round(overProb * 100)}%, dự kiến chi ${formatVND(projected)} trên ${formatVND(flexibleBudget)}${overDate ? `, chạm hạn mức khoảng ngày ${overDate.slice(8, 10)}/${overDate.slice(5, 7)}` : ''}.`);
  else
    parts.push(`Theo nhịp chi hiện tại, bạn dự kiến chi ${formatVND(projected)} trên ${formatVND(flexibleBudget)}, khả năng vượt ${Math.round((overProb ?? 0) * 100)}%.`);
  // Trung bình mức nên chi của các ngày thường / cuối tuần còn lại (không lấy riêng một ngày).
  const avgAllow = (pick: (wd: number) => boolean) => {
    const xs = future.map((f, idx) => (pick(f.weekday) ? allowanceOf(idx) : null)).filter((v): v is number => v !== null);
    return xs.length === 0 ? null : Math.floor(mean(xs) / 1000) * 1000;
  };
  const wd = avgAllow((d) => !isWeekend(d));
  const we = avgAllow(isWeekend);
  if (wd !== null && we !== null && we !== wd) parts.push(`Để vừa ngân sách: ngày thường trung bình ${formatVND(wd)}, cuối tuần trung bình ${formatVND(we)}.`);

  return {
    period: { start, end, today, daysLeft: next ? cycle.days(key) : cycle.daysLeft(today) },
    target: next ? 'next' : 'current',
    source: useHistory ? 'history' : 'default',
    historyDays: activeDays,
    runs,
    flexibleBudget,
    spentSoFar,
    projected,
    low: round1k(quantile(endSorted, 0.1)),
    high: round1k(quantile(endSorted, 0.9)),
    overProb,
    overDate,
    days,
    categories,
    patterns,
    allowance: { today: todayAllowance, weekday: wd, weekend: we },
    planned,
    highlights,
    summary: parts.join(' '),
  };
}
