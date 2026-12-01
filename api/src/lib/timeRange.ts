import { z } from 'zod';
import { normalizeVN } from './text';
import { addDays, addMonths, CALENDAR, shortDate, WEEKDAY_VI, weekdayOf, weekStartOf, type Cycle } from './time';

/**
 * Khoảng thời gian của một câu hỏi chi tiêu. Trợ lý trước đây chỉ biết "hôm nay / tuần này / tháng này" tính từ hôm nay
 * (QC 01/12: hỏi "hôm nay" mà trả số cả tháng, hỏi "tuần này" mà không nói tuần lấn sang tháng trước). Khoảng ở đây có
 * ngày đầu, ngày cuối và một nhãn để nói lại với người dùng; có thể nằm trong quá khứ (hôm qua, tuần trước, 15/11), hôm
 * nay, hoặc tương lai (ngày mai, thứ Bảy này, tuần sau) cho câu hỏi phân bổ.
 */
export type TimeScope = 'day' | 'week' | 'month' | 'range';

export interface TimeRange {
  from: string;
  to: string;
  scope: TimeScope;
  /** Nhãn tiếng Việt kèm ngày, vd "hôm qua (30/11)", "tuần trước (23/11 → 29/11)". */
  label: string;
}

/** Khoảng dài nhất trợ lý tính (tránh quét cả năm dữ liệu cho một câu chat). */
export const MAX_RANGE_DAYS = 92;

export const PERIOD_KEYS = [
  'today',
  'yesterday',
  'tomorrow',
  'this_week',
  'last_week',
  'next_week',
  '7d',
  '30d',
  'this_month',
  'last_month',
  // Tên cũ, giữ để model và test cũ vẫn chạy
  'week',
  'month',
] as const;
export type PeriodKey = (typeof PERIOD_KEYS)[number];

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày dạng YYYY-MM-DD')
  .refine((s) => validDate(s), 'Ngày không tồn tại');

/** Tham số thời gian dùng chung cho tool của trợ lý: một mốc có sẵn, một ngày, hoặc từ ngày tới ngày. */
export const timeArgShape = {
  period: z
    .enum(PERIOD_KEYS)
    .optional()
    .describe(
      'Mốc có sẵn: today, yesterday, tomorrow, this_week (thứ Hai → Chủ nhật tuần này), last_week, next_week, 7d (7 ngày gần nhất), 30d, this_month (kỳ ngân sách hiện tại), last_month (kỳ trước).',
    ),
  date: isoDate.optional().describe('Một ngày cụ thể YYYY-MM-DD, vd thứ Bảy này hay ngày 15/11. Dùng thay cho period.'),
  from: isoDate.optional().describe('Ngày đầu YYYY-MM-DD của khoảng tự chọn (đi cùng to).'),
  to: isoDate.optional().describe('Ngày cuối YYYY-MM-DD của khoảng tự chọn (đi cùng from).'),
};
export interface TimeArg {
  period?: PeriodKey;
  date?: string;
  from?: string;
  to?: string;
}

function validDate(s: string): boolean {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Số ngày trong khoảng, tính cả hai đầu. */
export function rangeDays(r: Pick<TimeRange, 'from' | 'to'>): number {
  return dayDiff(r.from, r.to) + 1;
}

/** Các ngày trong khoảng, cũ → mới. */
export function datesOf(r: Pick<TimeRange, 'from' | 'to'>): string[] {
  return Array.from({ length: rangeDays(r) }, (_, i) => addDays(r.from, i));
}

const span = (from: string, to: string) => `${shortDate(from)} → ${shortDate(to)}`;
const dayName = (date: string) => `${WEEKDAY_VI[weekdayOf(date)]} ${shortDate(date)}`;

function day(date: string, today: string): TimeRange {
  const d = dayDiff(today, date);
  const rel = d === 0 ? 'hôm nay' : d === -1 ? 'hôm qua' : d === 1 ? 'ngày mai' : d === -2 ? 'hôm kia' : d === 2 ? 'ngày kia' : null;
  return { from: date, to: date, scope: 'day', label: rel ? `${rel} (${dayName(date)})` : dayName(date) };
}

function week(start: string, which: 'tuần này' | 'tuần trước' | 'tuần sau'): TimeRange {
  const end = addDays(start, 6);
  return { from: start, to: end, scope: 'week', label: `${which} (${span(start, end)})` };
}

function period(key: string, cycle: Cycle, which: 'tháng này' | 'tháng trước' | 'tháng sau'): TimeRange {
  const from = cycle.start(key);
  const to = cycle.end(key);
  const name = cycle.payday === 1 ? which : which.replace('tháng', 'kỳ lương');
  return { from, to, scope: 'month', label: `${name} (${span(from, to)})` };
}

function range(from: string, to: string, label?: string): TimeRange {
  const [a, b] = from <= to ? [from, to] : [to, from];
  const end = rangeDays({ from: a, to: b }) > MAX_RANGE_DAYS ? addDays(a, MAX_RANGE_DAYS - 1) : b;
  return { from: a, to: end, scope: a === end ? 'day' : 'range', label: label ?? `từ ${shortDate(a)} đến ${shortDate(end)}` };
}

/** Mốc có sẵn → khoảng ngày (tháng theo kỳ ngân sách của người dùng). */
export function periodRange(key: PeriodKey, today: string, cycle: Cycle = CALENDAR): TimeRange {
  const cur = cycle.of(today);
  switch (key) {
    case 'today':
      return day(today, today);
    case 'yesterday':
      return day(addDays(today, -1), today);
    case 'tomorrow':
      return day(addDays(today, 1), today);
    case 'this_week':
    case 'week':
      return week(weekStartOf(today), 'tuần này');
    case 'last_week':
      return week(addDays(weekStartOf(today), -7), 'tuần trước');
    case 'next_week':
      return week(addDays(weekStartOf(today), 7), 'tuần sau');
    case '7d':
      return range(addDays(today, -6), today, `7 ngày gần nhất (${span(addDays(today, -6), today)})`);
    case '30d':
      return range(addDays(today, -29), today, `30 ngày gần nhất (${span(addDays(today, -29), today)})`);
    case 'this_month':
    case 'month':
      return period(cur, cycle, 'tháng này');
    case 'last_month':
      return period(addMonths(cur, -1), cycle, 'tháng trước');
  }
}

/** Tham số tool → khoảng ngày; không có tham số nào → null. */
export function resolveTimeArg(arg: TimeArg, today: string, cycle: Cycle = CALENDAR): TimeRange | null {
  if (arg.from && arg.to) return range(arg.from, arg.to);
  if (arg.date) return day(arg.date, today);
  if (arg.from) return range(arg.from, today);
  if (arg.period) return periodRange(arg.period, today, cycle);
  return null;
}

// ───────── Đọc mốc thời gian trong câu tiếng Việt ─────────

const WEEKDAY_WORDS: [RegExp, number][] = [
  [/^(hai|2)$/, 1],
  [/^(ba|3)$/, 2],
  [/^(tu|4)$/, 3],
  [/^(nam|5)$/, 4],
  [/^(sau|6)$/, 5],
  [/^(bay|7)$/, 6],
];

/** Ngày dd/mm(/yyyy) gần hôm nay nhất về phía trước hoặc sau (không ghi năm thì lấy năm khiến ngày gần hôm nay nhất). */
function dateFrom(dd: number, mm: number, yy: number | null, today: string): string | null {
  const ty = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, '0');
  const mk = (y: number) => `${y}-${pad(mm)}-${pad(dd)}`;
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  if (yy !== null) {
    const y = yy < 100 ? 2000 + yy : yy;
    return validDate(mk(y)) ? mk(y) : null;
  }
  const options = [ty - 1, ty, ty + 1].map(mk).filter(validDate);
  if (!options.length) return null;
  return options.sort((a, b) => Math.abs(dayDiff(today, a)) - Math.abs(dayDiff(today, b)))[0]!;
}

/**
 * Mốc thời gian trong câu người dùng; không có thì null. Hiểu: hôm nay/qua/kia, ngày mai/ngày kia, mấy hôm nay, N ngày
 * qua, thứ X (này/tuần trước/tuần sau/vừa rồi), cuối tuần, tuần này/trước/sau, tháng này/trước/sau, ngày 15, 15/11,
 * từ 10/11 đến 20/11. Thứ không kèm gì là thứ đó của tuần này.
 */
export function parseTimeRange(text: string, today: string, cycle: Cycle = CALENDAR): TimeRange | null {
  const t = normalizeVN(text).replace(/\s+/g, ' ');
  const ws = weekStartOf(today);

  // Từ ngày tới ngày: "từ 10/11 đến 20/11", "10/11 - 20/11"
  const between = t.match(/\b(?:tu )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))? ?(?:den|toi|-|→|->) ?(?:ngay )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (between) {
    const a = dateFrom(Number(between[1]), Number(between[2]), between[3] ? Number(between[3]) : null, today);
    const b = dateFrom(Number(between[4]), Number(between[5]), between[6] ? Number(between[6]) : null, today);
    if (a && b) return range(a, b);
  }
  // "từ ngày 10 đến ngày 20" (cùng tháng hiện tại)
  const betweenDays = t.match(/\btu ngay (\d{1,2}) (?:den|toi) (?:ngay )?(\d{1,2})\b/);
  if (betweenDays) {
    const a = dateFrom(Number(betweenDays[1]), Number(today.slice(5, 7)), null, today);
    const b = dateFrom(Number(betweenDays[2]), Number(today.slice(5, 7)), null, today);
    if (a && b) return range(a, b);
  }

  // Vài ngày gần đây
  const nDays = t.match(/\b(\d{1,2}) (ngay|hom|tuan) (qua|gan day|gan nhat|vua roi|vua qua|truoc|nay)\b/);
  if (nDays) {
    const n = Math.max(1, Number(nDays[1])) * (nDays[2] === 'tuan' ? 7 : 1);
    const from = addDays(today, -(Math.min(n, MAX_RANGE_DAYS) - 1));
    return range(from, today, `${n} ngày gần nhất (${span(from, today)})`);
  }
  if (/\b(may (bua|hom|ngay) (nay|qua|gan day)|dao gan day|dao nay|gan day)\b/.test(t)) return periodRange('7d', today, cycle);

  // Một ngày dd/mm(/yyyy)
  const dm = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/) ?? t.match(/\bngay (\d{1,2}) thang (\d{1,2})(?: nam (\d{4}))?\b/);
  if (dm) {
    const d = dateFrom(Number(dm[1]), Number(dm[2]), dm[3] ? Number(dm[3]) : null, today);
    if (d) return day(d, today);
  }

  // Ngày tương đối
  if (/\bhom kia\b/.test(t)) return day(addDays(today, -2), today);
  if (/\b(hom qua|toi qua|trua qua|sang qua)\b/.test(t)) return day(addDays(today, -1), today);
  if (/\b(ngay kia|ngay mot)\b/.test(t)) return day(addDays(today, 2), today);
  if (/\b(ngay mai|sang mai|trua mai|toi mai)\b/.test(t) || /(?<!khuyen )(?<!ban )\bmai\b(?! (mot|sau))/.test(t)) return day(addDays(today, 1), today);

  // Thứ trong tuần, cuối tuần
  const wd = t.match(/\b(?:thu (hai|ba|tu|nam|sau|bay|[2-7])|(chu nhat|cn))\b( (tuan nay|tuan truoc|tuan roi|tuan sau|tuan toi|vua roi|vua qua|truoc|nay|toi|tuan))?/);
  const weekend = /\bcuoi tuan\b/.test(t);
  if (wd || weekend) {
    const mod = (wd?.[3] ?? t.match(/\bcuoi tuan( (nay|truoc|roi|sau|toi))?/)?.[1] ?? '').trim();
    const shift = /truoc|roi|vua/.test(mod) ? -7 : /sau|toi/.test(mod) ? 7 : 0;
    if (weekend && !wd) {
      const sat = addDays(ws, 5 + shift);
      return range(sat, addDays(sat, 1), `cuối tuần ${shift < 0 ? 'trước' : shift > 0 ? 'sau' : 'này'} (${span(sat, addDays(sat, 1))})`);
    }
    const idx = wd![2] ? 6 : (WEEKDAY_WORDS.find(([re]) => re.test(wd![1]!))?.[1] ?? 1) - 1; // thứ Hai = 0, Chủ nhật = 6
    let date = addDays(ws, idx + shift);
    // "thứ Bảy vừa rồi" khi thứ Bảy tuần này chưa tới → thứ Bảy tuần trước
    if (/vua/.test(mod) && dayDiff(today, addDays(ws, idx)) < 0) date = addDays(ws, idx);
    return day(date, today);
  }

  if (/\b(tuan truoc|tuan roi|tuan vua roi|tuan vua qua)\b/.test(t)) return periodRange('last_week', today, cycle);
  if (/\b(tuan sau|tuan toi)\b/.test(t)) return periodRange('next_week', today, cycle);
  if (/\btuan nay\b/.test(t)) return periodRange('this_week', today, cycle);

  if (/\b(thang truoc|thang roi|ky truoc)\b/.test(t)) return periodRange('last_month', today, cycle);
  if (/\b(thang sau|thang toi|ky sau|ky toi)\b/.test(t)) return period(addMonths(cycle.of(today), 1), cycle, 'tháng sau');
  if (/\b(thang nay|ky nay)\b/.test(t)) return periodRange('this_month', today, cycle);

  // "tháng 11", "tháng 11 năm 2026": kỳ ngân sách mang khoá tháng đó (gần hôm nay nhất về phía trước)
  const mo = t.match(/\bthang (\d{1,2})\b(?: nam (\d{4}))?/);
  if (mo && Number(mo[1]) >= 1 && Number(mo[1]) <= 12) {
    const m = String(Number(mo[1])).padStart(2, '0');
    const ty = Number(today.slice(0, 4));
    const key = mo[2] ? `${mo[2]}-${m}` : `${ty}-${m}` > cycle.of(today) ? `${ty - 1}-${m}` : `${ty}-${m}`;
    const cur = cycle.of(today);
    const which = key === cur ? 'tháng này' : key < cur ? 'tháng trước' : 'tháng sau';
    const r = period(key, cycle, which);
    return { ...r, label: `tháng ${Number(mo[1])}/${key.slice(0, 4)} (${span(r.from, r.to)})` };
  }

  // "ngày 15" (không phải "15 ngày"): ngày đó của tháng hiện tại
  const dom = t.match(/\bngay (\d{1,2})\b(?! ?(ngay|thang|[/-]))/);
  if (dom) {
    const d = dateFrom(Number(dom[1]), Number(today.slice(5, 7)), Number(today.slice(0, 4)), today);
    if (d) return day(d, today);
  }

  if (/\b(hom nay|bua nay|ngay hom nay|nay chi|sang nay|trua nay|toi nay|chieu nay)\b/.test(t)) return day(today, today);
  return null;
}

/** Phần của khoảng đã qua hoặc là hôm nay (để đọc số đã chi); null khi cả khoảng còn ở phía trước. */
export function pastPart(r: TimeRange, today: string): TimeRange | null {
  if (r.from > today) return null;
  return r.to <= today ? r : { ...r, to: today };
}
