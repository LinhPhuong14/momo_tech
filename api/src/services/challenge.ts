import { formatVND, isFixedCost, type CategoryKey, type StreakProfile } from '@app/shared';
import type { BudgetRow, TransactionRow } from '../data/types';
import { addDays, daysInMonth, monthOf } from '../lib/time';

/**
 * Thử thách tuần (Thứ Hai → Chủ Nhật, giờ VN). Hàm thuần: chọn danh mục hay vượt nhất của từng người và đặt một trần chi
 * vừa sức, dựa trên chính lịch sử của họ. Không gọi LLM; câu giải thích là câu mẫu với số do code tính.
 *
 * - Ứng viên: danh mục có hạn mức (trừ Hoá đơn). Phần hạn mức của một tuần = tổng hạn mức tháng / số ngày tháng của từng
 *   ngày trong tuần, nên tuần vắt qua 2 tháng vẫn đúng.
 * - Xếp hạng theo số tuần vượt phần hạn mức tuần trong HISTORY_WEEKS tuần trước; hoà thì theo tỉ lệ chi/hạn mức của tuần
 *   gần nhất có chi, rồi ưu tiên thấp trước. Thiếu dữ liệu (< MIN_HISTORY_WEEKS tuần có chi) → xếp theo tỉ lệ chi tháng này.
 * - Trần = min(phần hạn mức tuần, trung vị chi tuần × k), k theo hồ sơ streak; không dưới FLOOR_RATIO × trung vị để còn
 *   đạt được; làm tròn xuống 10.000đ, tối thiểu 10.000đ.
 */

export const HISTORY_WEEKS = 4;
export const MIN_HISTORY_WEEKS = 2;
export const FLOOR_RATIO = 0.7;
export const MIN_TARGET = 10_000;
export const PROFILE_FACTOR: Record<StreakProfile, number> = { steady: 0.85, building: 0.9, recovering: 0.95 };

export interface ChallengeInput {
  /** Thứ Hai của tuần cần đề xuất. */
  weekStart: string;
  /** Hôm nay (để tính tỉ lệ chi tháng này khi thiếu dữ liệu). */
  today: string;
  /** Giao dịch từ weekStart − 7 × HISTORY_WEEKS tới hôm nay. */
  txns: TransactionRow[];
  /** Ngân sách theo tháng, gồm mọi tháng các tuần trên chạm tới. */
  budgets: Record<string, BudgetRow[]>;
  profile: StreakProfile;
}

export interface ChallengeCandidate {
  category: CategoryKey;
  target: number;
  weeklyLimit: number;
  /** Số tuần vượt trong các tuần trước; null khi thiếu dữ liệu. */
  overWeeks: number | null;
  median: number;
}

const down10k = (n: number) => Math.floor(n / 10_000) * 10_000;

/** Ngày từ `start` tới `start + 6`. */
export function weekDays(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

function limitOn(budgets: Record<string, BudgetRow[]>, key: CategoryKey, date: string): number {
  const m = monthOf(date);
  const b = (budgets[m] ?? []).find((x) => x.key === key);
  return b?.limit ? b.limit / daysInMonth(m) : 0;
}

export function weeklyLimit(budgets: Record<string, BudgetRow[]>, key: CategoryKey, weekStart: string): number {
  return Math.floor(weekDays(weekStart).reduce((s, d) => s + limitOn(budgets, key, d), 0) / 1000) * 1000;
}

/** Chi theo từng ngày của tuần cho một danh mục (không tính khoản thu). */
export function dailySpend(txns: TransactionRow[], key: CategoryKey, weekStart: string): number[] {
  const days = weekDays(weekStart);
  const out = days.map(() => 0);
  for (const t of txns) {
    if (t.isIncome || t.category !== key) continue;
    const i = days.indexOf(t.date);
    if (i >= 0) out[i]! += t.amount;
  }
  return out;
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Ứng viên đã xếp hạng, tốt nhất trước. Rỗng khi chưa có danh mục nào đặt hạn mức trong tuần này. */
export function rankChallenges(input: ChallengeInput): ChallengeCandidate[] {
  const { weekStart, txns, budgets, profile, today } = input;
  const keys = new Map<CategoryKey, BudgetRow>();
  for (const d of weekDays(weekStart)) for (const b of budgets[monthOf(d)] ?? []) if (!isFixedCost(b.key) && (b.limit ?? 0) > 0 && !keys.has(b.key)) keys.set(b.key, b);

  const pastWeeks = Array.from({ length: HISTORY_WEEKS }, (_, i) => addDays(weekStart, -7 * (i + 1)));
  const activeWeeks = pastWeeks.filter((w) => txns.some((t) => !t.isIncome && !isFixedCost(t.category) && t.date >= w && t.date <= addDays(w, 6))).length;
  const enough = activeWeeks >= MIN_HISTORY_WEEKS;

  const month = monthOf(today);
  const scored = [...keys.values()].map((b) => {
    const limit = weeklyLimit(budgets, b.key, weekStart);
    const weeks = pastWeeks.map((w) => ({ spent: sum(dailySpend(txns, b.key, w)), limit: weeklyLimit(budgets, b.key, w) }));
    const withSpend = weeks.filter((w) => w.spent > 0);
    const overWeeks = enough ? weeks.filter((w) => w.limit > 0 && w.spent > w.limit).length : null;
    const recent = withSpend[0];
    const ratio = enough
      ? recent && recent.limit > 0
        ? recent.spent / recent.limit
        : 0
      : (() => {
          const lim = (budgets[month] ?? []).find((x) => x.key === b.key)?.limit ?? 0;
          const spent = txns.filter((t) => !t.isIncome && t.category === b.key && monthOf(t.date) === month && t.date <= today).reduce((s, t) => s + t.amount, 0);
          return lim > 0 ? spent / lim : 0;
        })();
    const med = median(withSpend.map((w) => w.spent));
    return { b, limit, overWeeks, ratio, med };
  });

  scored.sort((x, y) => (y.overWeeks ?? 0) - (x.overWeeks ?? 0) || y.ratio - x.ratio || x.b.priority - y.b.priority || x.b.key.localeCompare(y.b.key));

  return scored
    .filter((s) => s.limit > 0)
    .map((s) => ({ category: s.b.key, weeklyLimit: s.limit, overWeeks: s.overWeeks, median: Math.round(s.med), target: challengeTarget(s.limit, s.med, profile) }));
}

/** Trần chi tuần: vừa sức theo lịch sử, không vượt phần hạn mức tuần trừ khi phần đó thấp hơn sàn đạt được. */
export function challengeTarget(weekly: number, med: number, profile: StreakProfile): number {
  const k = PROFILE_FACTOR[profile];
  const base = med > 0 ? Math.min(weekly, med * k) : weekly * k;
  const floor = down10k(med * FLOOR_RATIO);
  return Math.max(MIN_TARGET, down10k(base), floor);
}

/** Câu giải thích tất định cho thẻ thử thách. */
export function challengeReason(c: ChallengeCandidate, label: string): string {
  if (c.overWeeks === null || c.median === 0) {
    return `${label} đang dùng nhiều ngân sách nhất tháng này. Giữ dưới ${formatVND(c.target)} trong tuần để vào nhịp.`;
  }
  const how = c.overWeeks > 0 ? `${label} vượt ngân sách ${c.overWeeks} trong ${HISTORY_WEEKS} tuần trước` : `${label} là mục chi sát ngân sách nhất của bạn`;
  const tail = c.target < c.median ? 'vừa sức mà vẫn tiết kiệm hơn' : 'giúp bạn giữ nhịp';
  return `${how}, mỗi tuần thường chi ${formatVND(c.median)}. Mức ${formatVND(c.target)} ${tail}.`;
}
