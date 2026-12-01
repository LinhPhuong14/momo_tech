/**
 * Mọi phép tính "hôm nay"/"tháng này" đi qua file này, theo giờ Việt Nam.
 * Server chạy UTC → KHÔNG dùng new Date().getDate() trực tiếp ở chỗ khác.
 */
export const VN_TZ = 'Asia/Ho_Chi_Minh';

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: VN_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Lệch ngày ảo cho nút "Mô phỏng kết thúc ngày" (chỉ DEMO_MODE). */
let demoDayOffset = 0;
export function setDemoDayOffset(days: number): void {
  demoDayOffset = days;
}
export function getDemoDayOffset(): number {
  return demoDayOffset;
}

/** 'YYYY-MM-DD' theo giờ VN. */
export function todayVN(now: Date = new Date()): string {
  const real = fmt.format(now);
  return demoDayOffset === 0 ? real : addDays(real, demoDayOffset);
}

/** 'YYYY-MM' */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function currentMonthVN(now: Date = new Date()): string {
  return monthOf(todayVN(now));
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Số ngày còn lại trong tháng, tính cả hôm nay (≥1). */
export function daysLeftInMonth(today: string): number {
  const day = Number(today.slice(8, 10));
  return daysInMonth(monthOf(today)) - day + 1;
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Thứ hai của tuần chứa `date` (YYYY-MM-DD). */
export function weekStartOf(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = CN
  return addDays(date, -((dow + 6) % 7));
}

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

/** '2026-11' + (-12) → '2025-11'. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

export function firstDayOfMonth(month: string): string {
  return `${month}-01`;
}

const timeFmt = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TZ,
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  hour12: false,
});

/** ISO → 'HH:MM dd/MM' theo giờ VN (hiển thị lịch sử tái phân bổ). */
export function formatTimeVN(iso: string): string {
  const parts = Object.fromEntries(timeFmt.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.hour}:${parts.minute} ${parts.day}/${parts.month}`;
}

// ───────── Kỳ ngân sách theo ngày lương ─────────
/**
 * Kỳ ngân sách bắt đầu từ ngày lương `payday` (1..28) tới trước ngày lương tháng sau. Khoá kỳ là 'YYYY-MM' của tháng chứa
 * ngày bắt đầu, nên ngân sách, cảnh báo, tái phân bổ vẫn lưu theo cột `month` cũ. payday = 1 → đúng tháng dương lịch.
 * Ví dụ payday 10: kỳ '2026-11' = 10/11 → 09/12; ngày 05/12 thuộc kỳ '2026-11'.
 */
export const MIN_PAYDAY = 1;
/** 29, 30, 31 được phép (QC vòng 5, Linh duyệt 01/12): tháng ngắn hơn thì kỳ bắt đầu ngày cuối tháng; 31 = "Cuối tháng". */
export const MAX_PAYDAY = 31;
export const END_OF_MONTH_PAYDAY = 31;

export function clampPayday(p: number | null | undefined): number {
  if (!p || !Number.isFinite(p)) return 1;
  return Math.min(MAX_PAYDAY, Math.max(MIN_PAYDAY, Math.trunc(p)));
}

export interface Cycle {
  payday: number;
  /** Khoá kỳ chứa ngày `date`. */
  of(date: string): string;
  /** Ngày đầu kỳ. */
  start(key: string): string;
  /** Ngày cuối kỳ. */
  end(key: string): string;
  /** Số ngày của kỳ. */
  days(key: string): number;
  /** Số ngày còn lại của kỳ chứa `date`, tính cả hôm đó (≥1). */
  daysLeft(date: string): number;
  /** Ngày thứ mấy của kỳ (1-based). */
  dayIndex(date: string): number;
  /** Khoá kỳ hiện tại theo giờ VN. */
  current(now?: Date): string;
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function cycleOf(payday?: number | null): Cycle {
  const p = clampPayday(payday);
  // Ngày đầu kỳ trong tháng `key`: ngày lương, hoặc ngày cuối tháng nếu tháng đó ngắn hơn (lương ngày 30/31)
  const startDay = (key: string) => Math.min(p, daysInMonth(key));
  const start = (key: string) => `${key}-${String(startDay(key)).padStart(2, '0')}`;
  const end = (key: string) => addDays(start(addMonths(key, 1)), -1);
  const of = (date: string) => (Number(date.slice(8, 10)) >= startDay(monthOf(date)) ? monthOf(date) : previousMonth(monthOf(date)));
  return {
    payday: p,
    of,
    start,
    end,
    days: (key) => dayDiff(start(key), end(key)) + 1,
    daysLeft: (date) => dayDiff(date, end(of(date))) + 1,
    dayIndex: (date) => dayDiff(start(of(date)), date) + 1,
    current: (now) => of(todayVN(now)),
  };
}

/** Lịch dương: dùng cho chỗ chưa biết ngày lương (seed, test). */
export const CALENDAR = cycleOf(1);

/** 'YYYY-MM-DD' → 'dd/MM'. */
export function shortDate(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/** Thứ trong tuần theo tiếng Việt (0 = Chủ nhật). */
export const WEEKDAY_VI = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'] as const;
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}
