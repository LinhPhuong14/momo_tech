import { formatVND, isFixedCost, type CategoryKey, type StreakDay, type WrappedCard, type WrappedShare } from '@app/shared';
import type { ReallocationRow, TransactionRow } from '../data/types';
import { monthOf } from '../lib/time';

/**
 * Tổng kết tháng: hàm thuần, mọi con số do code tính. Chi tiêu ở đây là chi linh hoạt (không tính khoản thu và Hoá đơn),
 * cùng quy ước với streak, để danh mục "chi nhiều nhất" không phải lúc nào cũng là tiền nhà.
 * Câu diễn đạt là câu mẫu; có thể thay bằng câu của LLM nhưng phải qua bộ chặn số.
 */

export interface WrappedInput {
  month: string;
  prevMonth: string;
  /** Giao dịch của tháng và tháng trước. */
  txns: TransactionRow[];
  reallocations: ReallocationRow[];
  /** Trạng thái streak từng ngày của tháng. */
  streakDays: StreakDay[];
  label: (key: CategoryKey) => { label: string; icon: string };
}

export interface WrappedResult {
  activeDays: number;
  cards: WrappedCard[];
  share: WrappedShare;
}

const WEEKDAY = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const dm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const mm = (month: string) => `${Number(month.slice(5, 7))}`;
const pct = (n: number) => `${Math.round(n)}%`;
/** 3.24 → "3,2" */
const dec1 = (n: number) => (Math.round(n * 10) / 10).toString().replace('.', ',');

function flexible(txns: TransactionRow[], month: string): TransactionRow[] {
  return txns.filter((t) => !t.isIncome && !isFixedCost(t.category) && monthOf(t.date) === month);
}

function byKey<K extends string>(rows: TransactionRow[], key: (t: TransactionRow) => K): Map<K, number> {
  const m = new Map<K, number>();
  for (const t of rows) m.set(key(t), (m.get(key(t)) ?? 0) + t.amount);
  return m;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length === 0 ? 0 : s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Chuỗi dài nhất trong tháng: ngày không chi không làm đứt và không được cộng, như streak. */
export function longestStreak(days: StreakDay[]): number {
  let best = 0;
  let run = 0;
  for (const d of days) {
    if (d.status === 'met') best = Math.max(best, ++run);
    else if (d.status === 'missed' || d.status === 'no_goal') run = 0;
  }
  return best;
}

export function activeDays(txns: TransactionRow[], month: string): number {
  return new Set(txns.filter((t) => !t.isIncome && monthOf(t.date) === month).map((t) => t.date)).size;
}

export function buildWrapped(input: WrappedInput): WrappedResult {
  const { month, prevMonth } = input;
  const cur = flexible(input.txns, month);
  const total = cur.reduce((s, t) => s + t.amount, 0);
  const cards: WrappedCard[] = [];

  // 1. Danh mục chi nhiều nhất
  const cats = [...byKey(cur, (t) => t.category).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  let top: WrappedShare['top_category'] = null;
  if (cats[0] && total > 0) {
    const [key, amount] = cats[0];
    const { label, icon } = input.label(key);
    const share = Math.round((amount / total) * 100);
    top = { label, pct: share };
    cards.push({
      kind: 'top_category',
      title: 'Chi nhiều nhất',
      value: pct(share),
      detail: label,
      line: `${label} chiếm ${share}% chi tiêu tháng ${mm(month)} (không tính Hoá đơn), tổng ${formatVND(amount)}.`,
      icon,
    });
  }

  // 2. Ngày chi lớn nhất
  const days = [...byKey(cur, (t) => t.date).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  let ratio: number | null = null;
  if (days[0]) {
    const [date, amount] = days[0];
    const med = median(days.map(([, v]) => v));
    ratio = med > 0 ? Math.round((amount / med) * 10) / 10 : null;
    const wd = WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
    cards.push({
      kind: 'biggest_day',
      title: 'Ngày chi lớn nhất',
      value: ratio !== null && ratio > 1 ? `×${dec1(ratio)}` : formatVND(amount),
      detail: `${wd}, ${dm(date)}`,
      line:
        ratio !== null && ratio > 1
          ? `${wd} ${dm(date)} bạn chi ${formatVND(amount)}, gấp ${dec1(ratio)} lần một ngày bình thường (${formatVND(med)}).`
          : `Ngày chi cao nhất là ${dm(date)} với ${formatVND(amount)}, không quá một ngày bình thường${med > 0 ? ` (${formatVND(med)})` : ''}.`,
      icon: 'receipt',
    });
  }

  // 3. Cân lại ngân sách
  const moves = input.reallocations.filter((r) => r.month === month);
  const moved = moves.reduce((s, r) => s + r.amount, 0);
  cards.push({
    kind: 'reallocations',
    title: 'Cân lại ngân sách',
    value: `${moves.length} lần`,
    detail: moves.length ? `Đã chuyển ${formatVND(moved)}` : 'Không cần điều chỉnh',
    line: moves.length
      ? `Bạn đã cân lại ngân sách ${moves.length} lần, chuyển tổng ${formatVND(moved)} giữa các mục chi thay vì để mục chi vượt.`
      : `Tháng ${mm(month)} bạn không phải cân lại ngân sách lần nào.`,
    icon: 'transfer',
  });

  // 4. Streak dài nhất
  const streak = longestStreak(input.streakDays);
  cards.push({
    kind: 'longest_streak',
    title: 'Chuỗi dài nhất',
    value: `${streak} ngày`,
    detail: 'Liền nhau chi trong mức chi mỗi ngày',
    line:
      streak > 1
        ? `Chuỗi dài nhất của bạn là ${streak} ngày liền chi trong mức chi mỗi ngày.`
        : streak === 1
          ? 'Có ngày bạn giữ được mục tiêu, nhưng chưa được hai ngày liền nhau. Tháng mới thử nối dài nhé.'
          : 'Tháng này chưa có ngày nào giữ được mục tiêu. Tháng mới là cơ hội làm lại.',
    icon: 'flame',
  });

  // 5. So với tháng trước
  const prev = flexible(input.txns, prevMonth);
  const prevTotal = prev.reduce((s, t) => s + t.amount, 0);
  let change: number | null = null;
  if (prevTotal > 0) {
    change = Math.round(((total - prevTotal) / prevTotal) * 100);
    const prevCats = byKey(prev, (t) => t.category);
    const curCats = new Map(cats);
    let best: { key: CategoryKey; drop: number } | null = null;
    for (const [key, p] of prevCats) {
      const drop = Math.round(((p - (curCats.get(key) ?? 0)) / p) * 100);
      if (drop > 0 && (!best || drop > best.drop)) best = { key, drop };
    }
    const dir = change < 0 ? `giảm ${-change}%` : change > 0 ? `tăng ${change}%` : 'không đổi';
    const improved = best ? ` Trong đó ${input.label(best.key).label} giảm nhiều nhất: ${best.drop}%.` : '';
    cards.push({
      kind: 'vs_prev',
      title: `So với tháng ${mm(prevMonth)}`,
      value: change > 0 ? `+${change}%` : `${change}%`,
      detail: change < 0 ? 'Chi hằng ngày giảm' : change > 0 ? 'Chi hằng ngày tăng' : 'Chi hằng ngày giữ nguyên',
      line: `Chi tiêu hằng ngày (không tính hóa đơn cố định) ${dir} so với tháng ${mm(prevMonth)}.${improved}`,
      icon: change <= 0 ? 'check' : 'refresh',
    });
  }

  return {
    activeDays: activeDays(input.txns, month),
    cards,
    share: { month, top_category: top, biggest_day_ratio: ratio, reallocations: moves.length, longest_streak: streak, change_pct: change },
  };
}
