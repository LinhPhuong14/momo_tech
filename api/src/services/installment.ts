import { addMonths, type Cycle } from '../lib/time';

/** Số kỳ trả góp hay gặp; câu hỏi không nêu số kỳ thì so sánh cả ba. */
export const INSTALLMENT_OPTIONS = [3, 6, 12] as const;
export const MIN_MONTHS = 2;
export const MAX_MONTHS = 24;

export interface InstallmentPayment {
  /** Kỳ thứ mấy (1-based). */
  index: number;
  /** Ngày trả: ngày đầu của kỳ ngân sách đó (theo ngày lương). */
  due: string;
  amount: number;
}

/**
 * Lịch trả góp chia đều, chưa tính phí: kỳ đầu là đầu kỳ ngân sách sau kỳ chứa ngày mua, mỗi kỳ sau cách một kỳ ngân sách.
 * Mỗi kỳ làm tròn xuống 1.000đ, phần lẻ dồn vào kỳ đầu để tổng đúng bằng giá mua.
 */
export function installmentSchedule(total: number, months: number, purchaseDate: string, cycle: Cycle): InstallmentPayment[] {
  if (!Number.isInteger(total) || total <= 0) throw new RangeError('total must be a positive integer');
  if (!Number.isInteger(months) || months < MIN_MONTHS || months > MAX_MONTHS) throw new RangeError('months out of range');
  if (total < months * 1000) throw new RangeError('total too small for this many months');
  const each = Math.floor(total / months / 1000) * 1000;
  const first = total - each * (months - 1);
  const startKey = cycle.of(purchaseDate);
  return Array.from({ length: months }, (_, i) => ({
    index: i + 1,
    due: cycle.start(addMonths(startKey, i + 1)),
    amount: i === 0 ? first : each,
  }));
}
