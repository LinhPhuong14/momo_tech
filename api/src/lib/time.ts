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
