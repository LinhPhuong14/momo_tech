import type { SpendPatternSummary, SpendSimCategory, SpendSimDay, SpendSimResponse } from './contract';
import { formatVND } from './format';
import { isFixedCost } from './mood';

/**
 * Bộ chạy mô phỏng chi tiêu theo nhịp (Monte Carlo), dùng chung cho API và web.
 * API dựng `SimModel` từ lịch sử (services/spendSim.ts) một lần; web chạy `runSim` ngay trên máy mỗi khi người dùng chỉnh
 * kịch bản, nên kết quả đổi tức thì. Kịch bản gốc và kịch bản chỉnh dùng CÙNG chuỗi số ngẫu nhiên (cùng seed, mỗi ngày
 * rút cùng số lần), nên chênh lệch giữa hai bên chỉ do kịch bản, không do nhiễu.
 */

export const SIM_WEEKDAY_VI = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'] as const;

export interface SimModel {
  period: { start: string; end: string; today: string; daysLeft: number };
  target: 'current' | 'next';
  source: 'history' | 'default';
  historyDays: number;
  seed: number;
  /** Mọi danh mục của kỳ (cả chi cố định), hạn mức gốc. */
  /** priority: mức ưu tiên của mục (1 dự phòng đến 3 cao), dùng cho thứ tự bù phần vượt (compensationPlan). */
  categories: { key: string; label: string; icon: string; limit: number | null; fixed: boolean; priority?: 1 | 2 | 3 }[];
  /** Ngày đã qua của kỳ (kỳ hiện tại): chi linh hoạt thực tế theo danh mục. */
  past: { date: string; weekday: number; byCat: Record<string, number> }[];
  /** Ngày tới: nhóm hồ sơ lịch sử để lấy mẫu, trọng số nhịp (mức chi thường gặp) và trọng số nhịp phổ biến. */
  future: { date: string; weekday: number; phase: 0 | 1; pool: number[]; weight: number; dw: number }[];
  /** Hồ sơ chi linh hoạt từng ngày lịch sử, theo danh mục. */
  hist: Record<string, number>[];
  trend: number;
  /** Khi thiếu lịch sử: mức chi bình quân/ngày và tỉ trọng danh mục. */
  fallback: { rate: number; shares: [string, number][] };
  /** Trọng số nhịp của hôm nay và số đã chi hôm nay (cho "Hôm nay chi được"); null khi mô phỏng kỳ tới. */
  today: { weight: number; spent: number } | null;
  patterns: SpendPatternSummary;
  /** Trung vị chi linh hoạt một ngày theo thứ (0 = Chủ nhật), toàn bộ và theo danh mục: đường mốc "mức chi thường lệ". */
  medianByWeekday?: number[];
  medianByWeekdayCat?: Record<string, number[]>;
  /**
   * Hạn mức của kỳ lấy từ đâu trên dòng thời gian: set = người dùng đã đặt cho kỳ này; projected = kỳ tới chưa đặt,
   * Ví ước theo chi thực tế các kỳ gần nhất (kèm câu giải thích budgetNote).
   */
  budgetSource?: 'set' | 'projected';
  budgetNote?: string | null;
}

export interface SimPlanned {
  amount: number;
  category: string;
  date: string;
  label?: string;
}

export interface SimScenario {
  /** Hệ số theo danh mục: 0,8 = chi ít hơn 20%, 1,2 = nhiều hơn 20%. */
  catScale?: Record<string, number>;
  /** Hệ số chi cuối tuần (Thứ bảy, Chủ nhật). */
  weekendScale?: number;
  /** Số ngày không chi tiêu linh hoạt mỗi tuần (0..3), rơi vào các ngày thường ít chi nhất. */
  noSpendDays?: number;
  /** Đổi hạn mức theo danh mục (VND, có thể âm). */
  limitDelta?: Record<string, number>;
  /** Các khoản dự định chi. */
  planned?: SimPlanned[];
  /** Muốn để dành lại cuối kỳ (VND) trong ngân sách linh hoạt. */
  savingsGoal?: number;
  /**
   * Bớt một món trong mục chi ("bỏ trà sữa"): chỉ để diễn giải; phần bớt đã nằm trong catScale của mục đó.
   * share = tỉ lệ món đó trong mục theo lịch sử, cut = phần bớt (1 = bỏ hẳn).
   */
  itemCuts?: { label: string; key: string; share: number; cut: number }[];
}

export interface SimScenarioExtra {
  /** Ngân sách linh hoạt còn lại cuối kỳ theo trung vị (âm = vượt); null nếu chưa đặt ngân sách. */
  endBalance: number | null;
  /** Thứ được chọn làm ngày không chi (0 = Chủ nhật). */
  noSpendWeekdays: number[];
  plannedList: (SimPlanned & { label: string })[];
  goal: { target: number; reachProb: number; cutPerDay: number } | null;
  /** Ngân sách linh hoạt − dự kiến chi (âm = vượt) và tỉ lệ trên ngân sách; null nếu chưa đặt ngân sách. */
  savingsAmount: number | null;
  savingsPotentialPct: number | null;
  /** Khả năng giữ trong ngân sách = 1 − khả năng vượt. */
  keepWithinProb: number | null;
  /** Cộng dồn theo danh mục từng ngày (thực tế tới hôm nay, trung vị và khoảng 10–90% các ngày tới). */
  catDays: Record<string, { date: string; actual: boolean; cumExpected: number; cumLow: number; cumHigh: number }[]>;
  /**
   * Ngày chạm 90% / 100% hạn mức của từng danh mục linh hoạt có hạn mức: ngày sớm nhất mà ít nhất một nửa số lần chạy đã
   * chạm, tức chỗ đường trung vị cộng dồn cắt mốc. Đã chạm từ trước thì là hôm nay; null nếu tới cuối kỳ chưa tới một nửa
   * số lần chạy chạm.
   */
  catReach: Record<string, { date90: string | null; date100: string | null }>;
  /** Đường mốc: cộng dồn mức chi thường lệ (trung vị lịch sử theo thứ) từ đầu kỳ, toàn bộ và theo danh mục. */
  benchmark: { date: string; cum: number }[];
  catBenchmark: Record<string, { date: string; cum: number }[]>;
}

export type SimResult = SpendSimResponse & SimScenarioExtra;

export const SIM_RUNS = 400;

const round1k = (v: number) => Math.round(v / 1000) * 1000;
const floor1k = (v: number) => Math.floor(v / 1000) * 1000;
const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);
const isWeekend = (wd: number) => wd === 0 || wd === 6;
const pct = (p: number) => `${Math.round(p * 100)}%`;
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

function quantile(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return 0;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}

/** mulberry32: PRNG có seed. */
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

/** Thứ ngày thường (T2–T6) ít chi nhất theo nhịp, lấy `n` thứ. */
export function quietWeekdays(m: SimModel, n: number): number[] {
  if (n <= 0) return [];
  const byWd = new Map<number, number[]>();
  for (const f of m.future) if (!isWeekend(f.weekday)) byWd.set(f.weekday, [...(byWd.get(f.weekday) ?? []), f.weight]);
  return [...byWd.entries()]
    .map(([wd, ws]) => [wd, mean(ws)] as const)
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
    .slice(0, Math.min(3, n))
    .map(([wd]) => wd)
    .sort();
}

/**
 * `opts.categorySeries`: tính đường cộng dồn từng ngày cho các danh mục này (biểu đồ theo danh mục). Mặc định không tính,
 * vì mỗi danh mục thêm vài chục lần sắp xếp; màn Mô phỏng chỉ xin danh mục đang xem.
 */
export function runSim(m: SimModel, s: SimScenario = {}, runs = SIM_RUNS, opts: { categorySeries?: string[] } = {}): SimResult {
  const scale = (k: string) => Math.max(0, s.catScale?.[k] ?? 1);
  const wkScale = Math.max(0, s.weekendScale ?? 1);
  const noSpend = new Set(quietWeekdays(m, s.noSpendDays ?? 0));
  const labelOf = (k: string) => m.categories.find((c) => c.key === k)?.label ?? k;
  const limitOf = (k: string) => {
    const c = m.categories.find((x) => x.key === k);
    if (!c || c.limit === null) return s.limitDelta?.[k] ? Math.max(0, s.limitDelta[k]!) : null;
    return Math.max(0, c.limit + (s.limitDelta?.[k] ?? 0));
  };
  const flexCats = m.categories.filter((c) => !c.fixed && (limitOf(c.key) ?? 0) > 0);
  const flexibleBudget = flexCats.length > 0 ? flexCats.reduce((t, c) => t + limitOf(c.key)!, 0) : null;

  const first = m.future[0]?.date ?? '9999-12-31';
  const planned = (s.planned ?? []).filter((p) => p.amount > 0 && p.date >= first && p.date <= m.period.end).map((p) => ({ ...p, label: p.label ?? labelOf(p.category) }));
  const plannedFlex = planned.filter((p) => !isFixedCost(p.category));
  const plannedOn = (date: string) => plannedFlex.filter((p) => p.date === date);

  const spentByCat = new Map<string, number>();
  for (const d of m.past) for (const [k, v] of Object.entries(d.byCat)) spentByCat.set(k, (spentByCat.get(k) ?? 0) + v);
  const spentSoFar = [...spentByCat.values()].reduce((t, v) => t + v, 0);

  const factorFor = (wd: number) => (noSpend.has(wd) ? 0 : isWeekend(wd) ? wkScale : 1);
  // Tính sẵn ngoài vòng lặp: hồ sơ ngày dạng mảng, hệ số từng ngày, hệ số danh mục.
  const histEntries = m.hist.map((h) => Object.entries(h));
  const dayFactor = m.future.map((f) => factorFor(f.weekday) * m.trend);
  const scaleCache = new Map<string, number>();
  const sc = (k: string) => {
    let v = scaleCache.get(k);
    if (v === undefined) scaleCache.set(k, (v = scale(k)));
    return v;
  };
  const plannedByDay = m.future.map((f) => plannedOn(f.date));
  const random = rng(m.seed);
  const n = m.future.length;
  const dayTotals: number[][] = m.future.map(() => []);
  const cumTotals: number[][] = m.future.map(() => []);
  const endByCat = new Map<string, number[]>();
  const endTotals: number[] = [];
  const flexKeys = [...new Set([...m.categories.filter((c) => !c.fixed).map((c) => c.key), ...spentByCat.keys()])].filter((k) => !isFixedCost(k));
  const seriesKeys = flexKeys.filter((k) => opts.categorySeries?.includes(k));
  const catCum: Record<string, number[][]> = Object.fromEntries(seriesKeys.map((k) => [k, m.future.map(() => [] as number[])]));
  const crossIdx: number[] = [];
  // Mốc 90% và 100% (vượt) hạn mức của từng danh mục linh hoạt; mỗi lần chạy ghi ngày đầu tiên chạm mốc (−1 = đã chạm).
  const reachKeys = flexCats.map((c) => c.key);
  const reachTargets = reachKeys.map((k) => [Math.ceil(limitOf(k)! * 0.9), limitOf(k)! + 1]);
  const reachIdx: number[][][] = reachKeys.map(() => [[], []]);
  for (let r = 0; r < runs; r++) {
    let cum = spentSoFar;
    const cat = new Map(spentByCat);
    let crossed: number | null = flexibleBudget !== null && cum > flexibleBudget ? -1 : null;
    const hit: (number | null)[][] = reachTargets.map((ts, j) => ts.map((t) => ((spentByCat.get(reachKeys[j]!) ?? 0) >= t ? -1 : null)));
    for (let idx = 0; idx < n; idx++) {
      const f = m.future[idx]!;
      const fac = factorFor(f.weekday);
      let dayTotal = 0;
      if (m.source === 'history') {
        const pick = histEntries[f.pool[Math.floor(random() * f.pool.length)]!] ?? [];
        const dfac = dayFactor[idx]!;
        for (const [k, v] of pick) {
          const amt = round1k(v * dfac * sc(k));
          if (!amt) continue;
          cat.set(k, (cat.get(k) ?? 0) + amt);
          dayTotal += amt;
        }
      } else {
        // Luôn rút đủ 2 số để chuỗi ngẫu nhiên giống nhau giữa các kịch bản.
        const u1 = random();
        const u2 = random();
        if (m.fallback.rate > 0 && u1 >= 0.25) {
          const spend = (m.fallback.rate * f.dw * (0.4 + u2 * 1.2)) / 0.75;
          for (const [k, share] of m.fallback.shares) {
            const amt = round1k(spend * share * sc(k) * fac);
            if (!amt) continue;
            cat.set(k, (cat.get(k) ?? 0) + amt);
            dayTotal += amt;
          }
        }
      }
      for (const p of plannedByDay[idx]!) {
        cat.set(p.category, (cat.get(p.category) ?? 0) + p.amount);
        dayTotal += p.amount;
      }
      cum += dayTotal;
      dayTotals[idx]!.push(dayTotal);
      cumTotals[idx]!.push(cum);
      for (const k of seriesKeys) catCum[k]![idx]!.push(cat.get(k) ?? 0);
      if (crossed === null && flexibleBudget !== null && cum > flexibleBudget) crossed = idx;
      for (let j = 0; j < reachKeys.length; j++) {
        const v = cat.get(reachKeys[j]!) ?? 0;
        const h = hit[j]!;
        for (let l = 0; l < 2; l++) if (h[l] === null && v >= reachTargets[j]![l]!) h[l] = idx;
      }
    }
    hit.forEach((h, j) => h.forEach((v, l) => v !== null && reachIdx[j]![l]!.push(v)));
    endTotals.push(cum);
    for (const [k, v] of cat) {
      const arr = endByCat.get(k);
      if (arr) arr.push(v);
      else endByCat.set(k, [v]);
    }
    if (crossed !== null) crossIdx.push(crossed);
  }
  for (const [k, arr] of endByCat) while (arr.length < runs) arr.push(spentByCat.get(k) ?? 0);
  // Float64Array sắp xếp số nhanh hơn nhiều so với mảng thường có hàm so sánh (mỗi lần bấm nút là vài trăm lần sắp xếp).
  const sortNum = (xs: number[]) => Float64Array.from(xs).sort();

  // Mức nên chi: phần linh hoạt còn lại (trừ khoản dự định và phần muốn để dành) chia theo nhịp đã chỉnh.
  const goal = Math.max(0, s.savingsGoal ?? 0);
  const remainingFlex = flexibleBudget === null ? null : Math.max(0, flexibleBudget - spentSoFar - plannedFlex.reduce((t, p) => t + p.amount, 0) - goal);
  const weights = m.future.map((f) => {
    const fac = factorFor(f.weekday);
    return fac === 0 ? 0 : Math.max(f.weight * fac, 1);
  });
  const wSum = weights.reduce((t, w) => t + w, 0);
  const allowanceOf = (idx: number) => (remainingFlex === null || wSum === 0 ? null : floor1k((remainingFlex * weights[idx]!) / wSum));

  const bills = m.patterns.recurring;
  const billOn = (date: string) => bills.filter((b) => b.date === date).reduce((t, b) => t + b.amount, 0) + planned.filter((p) => isFixedCost(p.category) && p.date === date).reduce((t, p) => t + p.amount, 0);

  const days: SpendSimDay[] = [];
  let cumPast = 0;
  for (const d of m.past) {
    const total = Object.values(d.byCat).reduce((t, v) => t + v, 0);
    cumPast += total;
    days.push({ date: d.date, weekday: d.weekday, actual: total, expected: total, low: total, high: total, cumExpected: cumPast, cumLow: cumPast, cumHigh: cumPast, bills: 0, planned: 0, allowance: null });
  }
  m.future.forEach((f, idx) => {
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
      planned: plannedOn(f.date).reduce((t, p) => t + p.amount, 0),
      allowance: allowanceOf(idx),
    });
  });

  const endSorted = sortNum(endTotals);
  const projected = round1k(quantile(endSorted, 0.5));
  const overProb = flexibleBudget === null ? null : Math.round((endTotals.filter((v) => v > flexibleBudget).length / runs) * 100) / 100;
  let overDate: string | null = null;
  if (flexibleBudget !== null && crossIdx.length * 2 >= runs) {
    const idx = sortNum(crossIdx)[Math.floor(crossIdx.length / 2)]!;
    overDate = idx < 0 ? m.period.today : m.future[idx]!.date;
  }
  const half = Math.ceil(runs / 2);
  const reachDate = (xs: number[]): string | null => {
    if (xs.length < half) return null;
    const idx = sortNum(xs)[half - 1]!;
    return idx < 0 ? m.period.today : m.future[idx]!.date;
  };
  const catReach: SimScenarioExtra['catReach'] = Object.fromEntries(
    reachKeys.map((k, j) => [k, { date90: reachDate(reachIdx[j]![0]!), date100: reachDate(reachIdx[j]![1]!) }]),
  );

  const keys = new Set<string>([...flexCats.map((c) => c.key), ...endByCat.keys()]);
  const categories: SpendSimCategory[] = [...keys]
    .filter((k) => !isFixedCost(k))
    .map((k) => {
      const arr = sortNum(endByCat.get(k) ?? new Array(runs).fill(spentByCat.get(k) ?? 0));
      const c = m.categories.find((x) => x.key === k);
      const limit = limitOf(k);
      return {
        key: k as SpendSimCategory['key'],
        label: c?.label ?? k,
        icon: c?.icon ?? 'tag',
        limit,
        spent: spentByCat.get(k) ?? 0,
        projected: round1k(quantile(arr, 0.5)),
        low: round1k(quantile(arr, 0.1)),
        high: round1k(quantile(arr, 0.9)),
        overProb: limit === null || limit <= 0 ? null : Math.round((arr.filter((v) => v > limit).length / runs) * 100) / 100,
        ...(c?.priority ? { priority: c.priority } : {}),
      };
    })
    .sort((a, b) => (b.overProb ?? -1) - (a.overProb ?? -1) || b.projected - a.projected);

  const todayAllowance = (() => {
    if (remainingFlex === null || !m.today) return null;
    const fac = factorFor(Number(new Date(`${m.period.today}T00:00:00Z`).getUTCDay()));
    const w = fac === 0 ? 0 : Math.max(m.today.weight * fac, 1);
    const share = floor1k(((remainingFlex + m.today.spent) * w) / (wSum + w || 1));
    return Math.max(0, share - m.today.spent);
  })();
  const avgAllow = (pick: (wd: number) => boolean) => {
    const xs = m.future.map((f, idx) => (pick(f.weekday) && weights[idx]! > 0 ? allowanceOf(idx) : null)).filter((v): v is number => v !== null);
    return xs.length === 0 ? null : floor1k(mean(xs));
  };
  const wd = avgAllow((d) => !isWeekend(d));
  const we = avgAllow(isWeekend);

  const p = m.patterns;
  const highlights: string[] = [];
  if (p.weekendRatio !== null && p.weekendRatio >= 1.2) highlights.push(`Một ngày cuối tuần bạn thường chi gấp ${String(p.weekendRatio).replace('.', ',')} lần ngày thường.`);
  else if (p.weekendRatio !== null && p.weekendRatio <= 0.8) highlights.push(`Một ngày cuối tuần bạn thường chi bằng ${String(p.weekendRatio).replace('.', ',')} lần ngày thường.`);
  if (p.paydayLift !== null && p.paydayLift >= 1.2) highlights.push(`3 ngày đầu tháng (sau lương) bạn chi gấp ${String(p.paydayLift).replace('.', ',')} lần các ngày còn lại.`);
  if (p.peakWeekday !== null) highlights.push(`${SIM_WEEKDAY_VI[p.peakWeekday]} là ngày bạn chi nhiều nhất, trung bình ${formatVND(p.weekdayAvg[p.peakWeekday]!)}.`);
  if (bills[0]) highlights.push(`Khoản định kỳ sắp tới: ${bills[0].label} ${formatVND(bills[0].amount)} ngày ${ddmm(bills[0].date)}.`);
  if (m.source === 'default') highlights.push(`Lịch sử mới có ${m.historyDays} ngày có chi nên Ví dùng nhịp chi phổ biến: thứ Sáu tới Chủ nhật và 3 ngày đầu sau lương chi nhiều hơn.`);

  const parts: string[] = [];
  if (flexibleBudget === null) parts.push(`Theo nhịp chi này, tới cuối tháng bạn sẽ chi ${formatVND(projected)}.`);
  else if (overProb !== null && overProb >= 0.5)
    parts.push(`Theo nhịp chi này, khả năng vượt ngân sách là ${pct(overProb)}, dự kiến chi ${formatVND(projected)} trên ${formatVND(flexibleBudget)}${overDate ? `, chạm ngân sách ngày ${ddmm(overDate)}` : ''}.`);
  else parts.push(`Theo nhịp chi này, bạn dự kiến chi ${formatVND(projected)} trên ${formatVND(flexibleBudget)}, khả năng vượt ${pct(overProb ?? 0)}.`);
  if (wd !== null && we !== null && we !== wd) parts.push(`Để vừa ngân sách: ngày thường trung bình ${formatVND(wd)}, cuối tuần trung bình ${formatVND(we)}.`);

  const goalInfo =
    flexibleBudget === null || goal === 0
      ? null
      : {
          target: goal,
          reachProb: Math.round((endTotals.filter((v) => v <= flexibleBudget - goal).length / runs) * 100) / 100,
          cutPerDay: n > 0 ? Math.max(0, round1k((projected - (flexibleBudget - goal)) / n)) : 0,
        };

  // Theo danh mục: thực tế từng ngày đã qua, rồi đường dự kiến và khoảng 10–90% của các ngày tới.
  // Đường dự kiến đi theo dáng trung bình cộng dồn của các lần chạy, co giãn để kết thúc đúng trung vị cuối kỳ (số
  // `categories[].projected` mà Tổng quan và chat dùng). Trung vị từng ngày của mục chi thưa (mua sắm, giải trí vài lần một
  // tháng) đi ngang nhiều ngày rồi nhảy bậc, nên biểu đồ trông như mục đó sẽ không chi gì (QC 02/12). Trung bình thì tăng
  // đều theo xác suất có khoản chi mỗi ngày; số cuối kỳ vẫn là trung vị để một khoản mua lớn hiếm gặp trong lịch sử không
  // kéo dự kiến lên. Khoảng 10–90% nới ra cho chứa đường dự kiến (ngày đầu, ít lần chạy đã có khoản chi).
  const catDays: SimScenarioExtra['catDays'] = {};
  for (const k of seriesKeys) {
    const rows: SimScenarioExtra['catDays'][string] = [];
    let c = 0;
    for (const d of m.past) {
      c += d.byCat[k] ?? 0;
      rows.push({ date: d.date, actual: true, cumExpected: c, cumLow: c, cumHigh: c });
    }
    const start = spentByCat.get(k) ?? 0;
    const means = catCum[k]!.map((xs) => (xs.length ? xs.reduce((t, v) => t + v, 0) / xs.length : start));
    const endMedian = quantile(sortNum(catCum[k]![n - 1] ?? []), 0.5);
    const meanEnd = means[n - 1] ?? start;
    const stretch = meanEnd > start ? (endMedian - start) / (meanEnd - start) : 0;
    m.future.forEach((f, idx) => {
      const xs = sortNum(catCum[k]![idx]!);
      const mid = round1k(idx === n - 1 ? endMedian : start + (means[idx]! - start) * stretch);
      rows.push({ date: f.date, actual: false, cumExpected: mid, cumLow: Math.min(mid, round1k(quantile(xs, 0.1))), cumHigh: Math.max(mid, round1k(quantile(xs, 0.9))) });
    });
    catDays[k] = rows;
  }
  // Đường mốc "mức chi thường lệ": cộng dồn trung vị lịch sử theo thứ, cho mọi ngày của kỳ.
  const allDays = [...m.past.map((d) => ({ date: d.date, weekday: d.weekday })), ...m.future.map((f) => ({ date: f.date, weekday: f.weekday }))];
  const cumOf = (perWd: number[] | undefined) => {
    let c = 0;
    return allDays.map((d) => ({ date: d.date, cum: (c += perWd?.[d.weekday] ?? 0) }));
  };
  const benchmark = cumOf(m.medianByWeekday);
  const catBenchmark = Object.fromEntries(flexKeys.map((k) => [k, cumOf(m.medianByWeekdayCat?.[k])]));
  const savingsAmount = flexibleBudget === null ? null : flexibleBudget - projected;

  return {
    period: m.period,
    target: m.target,
    source: m.source,
    historyDays: m.historyDays,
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
    patterns: m.patterns,
    allowance: { today: todayAllowance, weekday: wd, weekend: we },
    planned: planned[0] ? { amount: planned[0].amount, category: planned[0].category as SpendSimCategory['key'], label: planned[0].label, date: planned[0].date } : null,
    highlights,
    summary: parts.join(' '),
    endBalance: flexibleBudget === null ? null : flexibleBudget - projected,
    noSpendWeekdays: [...noSpend].sort(),
    plannedList: planned,
    goal: goalInfo,
    savingsAmount,
    savingsPotentialPct: flexibleBudget === null || flexibleBudget === 0 ? null : Math.round(((savingsAmount ?? 0) / flexibleBudget) * 100) / 100,
    keepWithinProb: overProb === null ? null : Math.round((1 - overProb) * 100) / 100,
    catDays,
    catReach,
    benchmark,
    catBenchmark,
  };
}

/** Tóm tắt một kịch bản cho tính năng khác dùng (vd thử thách tuần): dự kiến chi, tiềm năng tiết kiệm, khoản sắp chi. */
export interface SimSummary {
  periodStart: string;
  periodEnd: string;
  today: string;
  daysLeft: number;
  flexibleBudget: number | null;
  spentSoFar: number;
  projectedSpend: number;
  savingsAmount: number | null;
  savingsPotentialPct: number | null;
  keepWithinProb: number | null;
  plannedOneOffs: (SimPlanned & { label: string })[];
  /** spent: đã chi của mục tới hôm nay. */
  byCategory: { key: string; label: string; limit: number | null; projected: number; spent: number }[];
  dailyAllowance: { date: string; weekday: number; amount: number }[];
}

export function simSummary(m: SimModel, s: SimScenario = {}): SimSummary {
  const r = runSim(m, s);
  return {
    periodStart: m.period.start,
    periodEnd: m.period.end,
    today: m.period.today,
    daysLeft: m.period.daysLeft,
    flexibleBudget: r.flexibleBudget,
    spentSoFar: r.spentSoFar,
    projectedSpend: r.projected,
    savingsAmount: r.savingsAmount,
    savingsPotentialPct: r.savingsPotentialPct,
    keepWithinProb: r.keepWithinProb,
    plannedOneOffs: r.plannedList,
    byCategory: r.categories.map((c) => ({ key: c.key, label: c.label, limit: c.limit, projected: c.projected, spent: c.spent })),
    dailyAllowance: r.days.filter((d) => d.actual === null).map((d) => ({ date: d.date, weekday: d.weekday, amount: d.allowance ?? 0 })),
  };
}

