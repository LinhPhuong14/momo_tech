import { normalizeVN } from './text';

/**
 * Phần trăm trong câu tiếng Việt: "20%", "36.5%", "36,5 %", "12,5 phần trăm". Giữ phần thập phân: trước đây
 * "giảm ăn uống 36,5%" bị đọc thành 5% hoặc bỏ qua vì dấu phẩy/chấm cắt câu và quy tắc chỉ nhận số nguyên.
 */
const PERCENT = /(?<![\d.,])(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:%|phan tram\b)/g;

const toNumber = (s: string) => Number(s.replace(',', '.'));

/** Mọi phần trăm trong câu, theo thứ tự (36,5% → 36.5). */
export function percentsIn(text: string): number[] {
  return [...normalizeVN(text).matchAll(PERCENT)].map((m) => toNumber(m[1]!));
}

/** Phần trăm đầu tiên trong câu, hoặc null. */
export function percentIn(text: string): number | null {
  return percentsIn(text)[0] ?? null;
}

/** Bỏ các phần trăm khỏi câu (đã bỏ dấu), để "36,5%" không bị đọc thành số tiền. */
export function stripPercents(normalized: string): string {
  return normalized.replace(PERCENT, ' ');
}
