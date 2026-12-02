import { normalizeVN } from '../lib/text';

/**
 * Số tiền người dùng nêu là cho MỘT lần chi hay phải dùng cho NHIỀU ngày?
 * "Còn 200k cho ăn uống từ hôm nay tới chủ nhật" → 200k phải đủ cho cả khoảng đó, không phải một bữa
 * (lỗi UAT 30/11: trợ lý gợi ý set 120k–180k cho một bữa). Trả về số ngày (tính cả hôm nay) hoặc null khi câu nói
 * về một lần chi ("bữa trưa", "hôm nay", "mỗi ngày") hoặc không nêu khoảng thời gian.
 */
export interface BudgetSpan {
  days: number;
  /** Mô tả khoảng thời gian để nói lại với người dùng, vd "từ hôm nay tới Chủ nhật". */
  label: string;
}

const WEEKDAYS: { re: RegExp; dow: number; name: string }[] = [
  { re: /\b(thu hai|thu 2|t2)\b/, dow: 1, name: 'thứ Hai' },
  { re: /\b(thu ba|thu 3|t3)\b/, dow: 2, name: 'thứ Ba' },
  { re: /\b(thu tu|thu 4|t4)\b/, dow: 3, name: 'thứ Tư' },
  { re: /\b(thu nam|thu 5|t5)\b/, dow: 4, name: 'thứ Năm' },
  { re: /\b(thu sau|thu 6|t6)\b/, dow: 5, name: 'thứ Sáu' },
  { re: /\b(thu bay|thu 7|t7)\b/, dow: 6, name: 'thứ Bảy' },
  { re: /\b(chu nhat|cn)\b/, dow: 0, name: 'Chủ nhật' },
];

/** Thứ trong tuần của ngày 'YYYY-MM-DD' (0 = Chủ nhật). */
function dowOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Số ngày từ hôm nay tới thứ `target` gần nhất, tính cả hai đầu (tuần bắt đầu thứ Hai, kết thúc Chủ nhật). */
function daysUntil(today: string, target: number): number {
  const from = (dowOf(today) + 6) % 7; // thứ Hai = 0
  const to = (target + 6) % 7;
  return (to >= from ? to - from : to - from + 7) + 1;
}

export function budgetSpan(text: string, today: string, daysLeftInPeriod: number): BudgetSpan | null {
  const t = normalizeVN(text);
  // "1tr cho 15 ngày, mỗi ngày 3 bữa": số ngày nói rõ sau "cho/trong" thắng chữ "mỗi ngày" phía sau (Linh 02/12)
  const forDays = t.match(/\b(cho|trong|dung|xai|tieu|an)\s+(\d{1,2}) ngay\b/);
  if (forDays && Number(forDays[2]) >= 2) return { days: Math.min(Number(forDays[2]), 62), label: `${Number(forDays[2])} ngày` };
  // Một lần chi: không chia
  if (/\b(moi ngay|1 ngay thoi|mot bua|1 bua|bua (sang|trua|toi|xe)|toi nay|trua nay|sang nay|hom nay thoi)\b/.test(t)) return null;

  const n = t.match(/\b(\d{1,2}) ngay\b/);
  if (n && Number(n[1]) >= 2) return { days: Math.min(Number(n[1]), 62), label: `${Number(n[1])} ngày` };
  const w = t.match(/\b(\d) tuan\b/);
  if (w && Number(w[1]) >= 1) return { days: Number(w[1]) * 7, label: `${Number(w[1])} tuần` };

  // "tới/đến/hết thứ X", "từ hôm nay tới chủ nhật"
  const until = t.match(/\b(toi|den|het|cho toi|cho den)\s+(thu hai|thu ba|thu tu|thu nam|thu sau|thu bay|thu [2-7]|chu nhat|cn)\b/);
  if (until) {
    const wd = WEEKDAYS.find((x) => x.re.test(until[2]!))!;
    const days = daysUntil(today, wd.dow);
    if (days >= 2) return { days, label: `từ hôm nay tới ${wd.name}` };
  }
  if (/\b(ca tuan|tuan nay|cuoi tuan|het tuan)\b/.test(t)) {
    const days = daysUntil(today, 0);
    if (days >= 2) return { days, label: 'từ hôm nay tới Chủ nhật' };
  }
  if (/\b(cuoi thang|het thang|ca thang|thang nay|ky nay|het ky|cuoi ky)\b/.test(t) && daysLeftInPeriod >= 2) {
    return { days: daysLeftInPeriod, label: 'tới hết kỳ' };
  }
  return null;
}
