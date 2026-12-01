import { formatVND, isFixedCost, type BudgetProposalItem, type CategoryKey, type Priority } from '@app/shared';
import type { BudgetRow, ReallocationRow, TransactionRow } from '../data/types';

/**
 * Lập kế hoạch: đề xuất ngân sách kỳ sau và mô phỏng mục tiêu tiết kiệm. Hàm thuần, mọi số do code tính.
 */

const round = (v: number, step: number) => Math.round(v / step) * step;
const ceilTo = (v: number, step: number) => Math.ceil(v / step) * step;

// ───────── Đề xuất ngân sách kỳ sau ─────────

export interface PeriodData {
  key: string;
  /** Chi theo danh mục trong kỳ; kỳ đang chạy đã được ngoại suy tới cuối kỳ (trừ chi cố định). */
  spent: Map<string, number>;
  reallocs: ReallocationRow[];
}

export interface ProposalInput {
  current: BudgetRow[];
  /** Tối đa 3 kỳ gần nhất, cũ → mới. */
  periods: PeriodData[];
}

/** Đệm trên mức chi thường theo ưu tiên. Không có hệ số dưới 1: đề xuất không bao giờ thấp hơn mức bạn thường chi (QC vòng 4). */
const PRIORITY_FACTOR: Record<Priority, number> = { 1: 1, 2: 1, 3: 1.05 };
export const PROPOSAL_STEP = 50_000;

/** Trung vị: một kỳ đột biến (vd Hóa đơn 3.620.000đ một tháng) không kéo cả đề xuất lên. */
export function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * Mục tiêu từng danh mục dựa trên mức chi thường (trung vị các kỳ, làm tròn lên 10.000đ):
 * - chi linh hoạt: không thấp hơn mức chi thường; ưu tiên cao được đệm 5%, làm tròn lên 50.000đ;
 * - chi cố định: trung vị làm tròn lên 50.000đ (bỏ qua tháng đột biến);
 * - danh mục nhận tái phân bổ ≥ 2 kỳ không thấp hơn hạn mức hiện tại + trung bình phần nhận.
 * Tổng vượt tổng hiện tại thì chỉ cắt phần đệm dư (trên mức chi thường) ở danh mục ưu tiên thấp trước, và ghi rõ khoản đó
 * bù cho danh mục nào. Không đủ để cân thì tổng đề xuất cao hơn hiện tại: nói thật là bạn đang chi nhiều hơn ngân sách,
 * thay vì khuyên một mức chắc chắn vượt.
 */
export function proposeBudget(i: ProposalInput): BudgetProposalItem[] {
  const n = i.periods.length;
  const rows = i.current.filter((b) => b.limit !== null && b.limit > 0);
  const totalCurrent = rows.reduce((s, b) => s + b.limit!, 0);
  const info = rows.map((b) => {
    const spends = i.periods.map((p) => p.spent.get(b.key) ?? 0);
    const typical = ceilTo(median(spends), 10_000);
    const inPeriods = i.periods.filter((p) => p.reallocs.some((r) => r.toCategory === b.key)).length;
    const outPeriods = i.periods.filter((p) => p.reallocs.some((r) => r.fromCategory === b.key)).length;
    const reallocIn = i.periods.flatMap((p) => p.reallocs).filter((r) => r.toCategory === b.key).reduce((s, r) => s + r.amount, 0);
    const reallocOut = i.periods.flatMap((p) => p.reallocs).filter((r) => r.fromCategory === b.key).reduce((s, r) => s + r.amount, 0);
    let target: number;
    if (typical === 0) target = b.limit!;
    else if (isFixedCost(b.key)) target = ceilTo(typical, PROPOSAL_STEP);
    else target = ceilTo(typical * PRIORITY_FACTOR[b.priority], PROPOSAL_STEP);
    if (inPeriods >= 2) target = Math.max(target, ceilTo(b.limit! + reallocIn / Math.max(1, inPeriods), PROPOSAL_STEP));
    // Sàn: mức chi thường (chưa có dữ liệu thì giữ hạn mức hiện tại không bị cắt).
    const floor = typical === 0 ? target : Math.max(10_000, typical);
    return { b, avgSpent: typical, inPeriods, outPeriods, reallocIn, reallocOut, target: Math.max(10_000, target), floor, cutFor: [] as string[] };
  });

  // Cân tổng: chỉ cắt phần đệm trên mức chi thường, ưu tiên thấp trước; ghi lại khoản cắt bù cho ai.
  let diff = info.reduce((s, x) => s + x.target, 0) - totalCurrent;
  if (diff > 0) {
    const gainers = info.filter((x) => x.target > x.b.limit!).sort((a, b) => b.target - b.b.limit! - (a.target - a.b.limit!));
    for (const x of [...info].sort((a, b) => a.b.priority - b.b.priority || b.target - b.floor - (a.target - a.floor))) {
      if (diff <= 0) break;
      const cut = Math.min(diff, x.target - x.floor);
      if (cut > 0) {
        x.target -= cut;
        diff -= cut;
        x.cutFor = gainers.filter((g) => g !== x).map((g) => g.b.label).slice(0, 2);
      }
    }
  }

  const items = i.current.map((b): BudgetProposalItem => {
    const x = info.find((y) => y.b.key === b.key);
    if (!x) return { key: b.key, label: b.label, icon: b.icon, priority: b.priority, current: b.limit, proposed: b.limit, avgSpent: 0, reallocIn: 0, reallocOut: 0, reason: null };
    return {
      key: b.key,
      label: b.label,
      icon: b.icon,
      priority: b.priority,
      current: b.limit,
      proposed: x.target,
      avgSpent: x.avgSpent,
      reallocIn: x.reallocIn,
      reallocOut: x.reallocOut,
      reason: reasonFor(b, x, n),
    };
  });
  return items;
}

function reasonFor(
  b: BudgetRow,
  x: { target: number; avgSpent: number; inPeriods: number; outPeriods: number; reallocIn: number; cutFor: string[] },
  n: number,
): string | null {
  const cur = b.limit ?? 0;
  const delta = x.target - cur;
  if (Math.abs(delta) < 10_000) return null;
  const ky = n === 1 ? 'kỳ gần nhất' : `${n} kỳ gần nhất`;
  const usual = `${ky} bạn thường chi khoảng ${formatVND(x.avgSpent)}`;
  if (delta > 0) {
    if (x.inPeriods >= 2) return `Tăng ${formatVND(delta)} vì ${x.inPeriods} kỳ liền bạn đều phải lấy bù cho danh mục này.`;
    return `Tăng ${formatVND(delta)}: ${usual}, hạn mức đang ${formatVND(cur)} nên dễ vượt.`;
  }
  const cut = x.cutFor.length ? ` Phần giảm dùng để bù cho ${x.cutFor.join(' và ')}.` : '';
  if (x.outPeriods >= 2) return `Giảm ${formatVND(-delta)} vì ${x.outPeriods} kỳ liền bạn đều lấy bù từ đây.${cut}`;
  return `Giảm ${formatVND(-delta)}: ${usual}, thấp hơn hạn mức ${formatVND(cur)}.${cut}`;
}

// ───────── Mô phỏng mục tiêu tiết kiệm ─────────

export interface SavingsCategory {
  key: CategoryKey;
  label: string;
  priority: Priority;
  limit: number;
  /** Chi trung bình một kỳ (dùng cho phương án "cắt phần dư"). */
  avgSpent: number;
}

export interface SavingsOption {
  id: 'low_priority_first' | 'proportional' | 'slack_first';
  title: string;
  cuts: { key: CategoryKey; label: string; cut: number; newLimit: number }[];
  monthlySaving: number;
  feasible: boolean;
  note: string;
}

export interface SavingsPlan {
  target: number;
  months: number;
  perMonth: number;
  flexibleTotal: number;
  options: SavingsOption[];
}

/** Mỗi danh mục không cắt quá 40% hạn mức (vẫn phải sống được). */
export const MAX_CUT_SHARE = 0.4;

export function planSavings(target: number, months: number, cats: SavingsCategory[]): SavingsPlan {
  const perMonth = ceilTo(target / months, 1000);
  const flex = cats.filter((c) => !isFixedCost(c.key) && c.limit > 0);
  const flexibleTotal = flex.reduce((s, c) => s + c.limit, 0);
  const cap = (c: SavingsCategory) => round(c.limit * MAX_CUT_SHARE, 1000);

  const greedy = (order: SavingsCategory[], room: (c: SavingsCategory) => number, need = perMonth) => {
    let left = need;
    const cuts: SavingsOption['cuts'] = [];
    for (const c of order) {
      if (left <= 0) break;
      const cut = Math.min(left, room(c));
      if (cut <= 0) continue;
      cuts.push({ key: c.key, label: c.label, cut, newLimit: c.limit - cut });
      left -= cut;
    }
    return { cuts, saved: need - Math.max(0, left) };
  };

  const a = greedy([...flex].sort((x, y) => x.priority - y.priority || y.limit - x.limit), cap);
  const prop = flex.map((c) => {
    const cut = Math.min(cap(c), ceilTo((perMonth * c.limit) / (flexibleTotal || 1), 1000));
    return { key: c.key, label: c.label, cut, newLimit: c.limit - cut };
  }).filter((x) => x.cut > 0);
  const propSaved = prop.reduce((s, x) => s + x.cut, 0);
  const slackRoom = (c: SavingsCategory) => Math.min(cap(c), Math.max(0, round(c.limit - c.avgSpent, 1000)));
  const s1 = greedy([...flex].sort((x, y) => slackRoom(y) - slackRoom(x)), slackRoom);
  const s = s1.saved >= perMonth ? s1 : (() => {
    // Phần dư chưa đủ: cắt tiếp theo ưu tiên thấp trước.
    const used = new Map(s1.cuts.map((x) => [x.key, x.cut]));
    const more = greedy([...flex].sort((x, y) => x.priority - y.priority), (c) => cap(c) - (used.get(c.key) ?? 0), perMonth - s1.saved);
    for (const m of more.cuts) used.set(m.key, (used.get(m.key) ?? 0) + m.cut);
    const cuts = flex.filter((c) => used.has(c.key)).map((c) => ({ key: c.key, label: c.label, cut: used.get(c.key)!, newLimit: c.limit - used.get(c.key)! })).sort((x, y) => y.cut - x.cut);
    return { cuts, saved: Math.min(perMonth, cuts.reduce((x, y) => x + y.cut, 0)) };
  })();

  const opt = (id: SavingsOption['id'], title: string, cuts: SavingsOption['cuts'], saved: number, how: string): SavingsOption => ({
    id,
    title,
    cuts,
    monthlySaving: saved,
    feasible: saved >= perMonth,
    note: saved >= perMonth ? how : `Chỉ để dành được ${formatVND(saved)} mỗi kỳ nếu không cắt quá ${Math.round(MAX_CUT_SHARE * 100)}% mỗi danh mục; cần kéo dài thời gian hoặc giảm mục tiêu.`,
  });
  return {
    target,
    months,
    perMonth,
    flexibleTotal,
    options: [
      opt('low_priority_first', 'Cắt danh mục ưu tiên thấp trước', a.cuts, a.saved, 'Giữ nguyên danh mục ưu tiên cao, cắt từ danh mục ưu tiên thấp.'),
      opt('proportional', 'Chia đều theo hạn mức', prop, propSaved, 'Mỗi danh mục bớt một phần tương ứng hạn mức, không danh mục nào bị cắt mạnh.'),
      opt('slack_first', 'Dùng phần dư thường có', s.cuts, s.saved, 'Cắt trước ở danh mục mà bạn thường chi không hết.'),
    ],
  };
}

/** Chi theo danh mục của các giao dịch. */
export function spentMap(txns: TransactionRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of txns) if (!t.isIncome) m.set(t.category, (m.get(t.category) ?? 0) + t.amount);
  return m;
}
