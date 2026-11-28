/** Tháng đang xem trên Tổng quan (US-01: month selector ← →), lưu ở ?month= để tải lại / chia sẻ link vẫn đúng. */

/** Xem lại tối đa 12 tháng trước; không xem tháng tương lai. */
export const MONTHS_BACK = 12;

/** '2026-11' + (-1) → '2026-10'. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** ?month= hợp lệ và nằm trong [current − 12 tháng, current]; còn lại (thiếu, sai, tương lai) → current. */
export function viewMonthOf(raw: string | null, current: string): string {
  if (!raw || !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return current;
  return raw <= current && raw >= shiftMonth(current, -MONTHS_BACK) ? raw : current;
}

export function dashboardHref(month: string, current: string): string {
  return month === current ? '/dashboard' : `/dashboard?month=${month}`;
}
