import type { CategoryKey } from '@app/shared';
import type { TransactionRow } from '../data/types';
import { addDays, weekdayOf, WEEKDAY_VI } from '../lib/time';

/**
 * Phân tích "vì sao vượt" (tool chỉ đọc của agent). Hàm thuần, mọi số do code tính.
 * - frequencyVsTicket: chi nhiều lần hơn hay mỗi lần nhiều tiền hơn so với cùng số ngày kỳ trước, kèm khoản bất thường.
 * - weekdayBreakdown: chi dồn vào thứ nào trong tuần.
 */

const spendOf = (txns: TransactionRow[], key: CategoryKey | null) => txns.filter((t) => !t.isIncome && (!key || t.category === key));
const round1k = (v: number) => Math.round(v / 1000) * 1000;

export interface FrequencyTicket {
  current: { count: number; total: number; avgTicket: number };
  previous: { count: number; total: number; avgTicket: number };
  /** Phần chênh lệch do số lần chi (Δlần × giá trị trung bình kỳ trước). */
  fromFrequency: number;
  /** Phần chênh lệch do mỗi lần chi nhiều/ít hơn (Δgiá trị trung bình × số lần kỳ này). */
  fromTicket: number;
  /** 'frequency' | 'ticket' | 'both' | 'none' | 'no_history'. */
  driver: 'frequency' | 'ticket' | 'both' | 'none' | 'no_history';
  /** Khoản lớn bất thường (≥ 2,5 lần trung vị và ≥ 100.000đ), lớn nhất trước. */
  outliers: { date: string; amount: number; timesMedian: number }[];
}

function stats(rows: TransactionRow[]) {
  const total = rows.reduce((s, t) => s + t.amount, 0);
  return { count: rows.length, total, avgTicket: rows.length ? round1k(total / rows.length) : 0 };
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function outliersOf(rows: TransactionRow[], minAmount = 100_000, factor = 2.5): FrequencyTicket['outliers'] {
  if (rows.length < 4) return [];
  const med = median(rows.map((t) => t.amount));
  if (med <= 0) return [];
  return rows
    .filter((t) => t.amount >= minAmount && t.amount >= med * factor)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3)
    .map((t) => ({ date: t.date, amount: t.amount, timesMedian: Math.round((t.amount / med) * 10) / 10 }));
}

export function frequencyVsTicket(cur: TransactionRow[], prev: TransactionRow[], key: CategoryKey | null): FrequencyTicket {
  const a = spendOf(cur, key);
  const b = spendOf(prev, key);
  const current = stats(a);
  const previous = stats(b);
  const fromFrequency = round1k((current.count - previous.count) * previous.avgTicket);
  const fromTicket = round1k((current.avgTicket - previous.avgTicket) * current.count);
  let driver: FrequencyTicket['driver'];
  if (previous.count === 0) driver = 'no_history';
  else if (Math.abs(current.total - previous.total) < Math.max(50_000, previous.total * 0.05)) driver = 'none';
  else {
    const f = Math.abs(fromFrequency);
    const t = Math.abs(fromTicket);
    driver = f > t * 2 ? 'frequency' : t > f * 2 ? 'ticket' : 'both';
  }
  return { current, previous, fromFrequency, fromTicket, driver, outliers: outliersOf(a) };
}

export interface WeekdayRow {
  weekday: number;
  name: string;
  total: number;
  count: number;
  /** Số lần thứ đó xuất hiện trong khoảng. */
  days: number;
  /** total / days, làm tròn 1.000đ. */
  avgPerDay: number;
  share: number;
}

export function weekdayBreakdown(txns: TransactionRow[], key: CategoryKey | null, from: string, to: string): { rows: WeekdayRow[]; peak: WeekdayRow | null; total: number } {
  const rows: WeekdayRow[] = WEEKDAY_VI.map((name, weekday) => ({ weekday, name, total: 0, count: 0, days: 0, avgPerDay: 0, share: 0 }));
  for (let d = from; d <= to; d = addDays(d, 1)) rows[weekdayOf(d)]!.days++;
  for (const t of spendOf(txns, key)) {
    if (t.date < from || t.date > to) continue;
    const r = rows[weekdayOf(t.date)]!;
    r.total += t.amount;
    r.count++;
  }
  const total = rows.reduce((s, r) => s + r.total, 0);
  for (const r of rows) {
    r.avgPerDay = r.days ? round1k(r.total / r.days) : 0;
    r.share = total ? Math.round((r.total / total) * 100) / 100 : 0;
  }
  // Thứ hai trước, chủ nhật cuối (thói quen đọc của người Việt).
  const ordered = [...rows.slice(1), rows[0]!];
  const peak = total > 0 ? [...ordered].sort((a, b) => b.avgPerDay - a.avgPerDay)[0]! : null;
  return { rows: ordered, peak, total };
}
