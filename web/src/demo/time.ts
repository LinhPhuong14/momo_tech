/** Giờ Việt Nam (Asia/Ho_Chi_Minh) cho phía web. Không dùng getDate()/getHours() trần. */
const TZ = 'Asia/Ho_Chi_Minh';

/** 'YYYY-MM' của tháng hiện tại theo giờ VN. */
export function monthVN(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  return `${y}-${m}`;
}

/** 'HH:MM' theo giờ VN. */
export function clockVN(now = new Date()): string {
  return new Intl.DateTimeFormat('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
}

/** 'YYYY-MM' → 'Tháng 11'. */
export function monthLabel(month: string): string {
  return `Tháng ${Number(month.slice(5, 7))}`;
}

/** Lời chào theo giờ VN. */
export function greetingVN(now = new Date()): string {
  const h = Number(clockVN(now).slice(0, 2));
  return h < 11 ? 'Chào buổi sáng' : h < 14 ? 'Chào buổi trưa' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
}

/** 'YYYY-MM' → '11/2026' (spec US-02: "Ngân sách tháng [MM/YYYY]"). */
export function monthSlash(month: string): string {
  return `${month.slice(5, 7)}/${month.slice(0, 4)}`;
}

/** ISO → '28/11 14:35' theo giờ VN (spec US-03: "Lần tái phân bổ gần nhất: DD/MM HH:MM"). */
export function dateTimeVN(iso: string): string {
  const d = new Date(iso);
  // vi-VN in ngày/tháng là "28-11" nên ghép tay cho đúng "28/11"
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}/${get('month')} ${clockVN(d)}`;
}

/** 'YYYY-MM-DD' của hôm nay theo giờ VN. */
export function todayVN(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const DAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

/** '2026-11-27' → 'Hôm nay' / 'Hôm qua' / 'Thứ sáu, 27/11'. */
export function dayLabel(date: string, today: string): string {
  const d = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  const t = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const diff = Math.round((t - d) / 86_400_000);
  if (diff === 0) return 'Hôm nay';
  if (diff === 1) return 'Hôm qua';
  return `${DAY_NAMES[new Date(d).getUTCDay()]}, ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}
