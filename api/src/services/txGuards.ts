import { createHash } from 'node:crypto';
import { formatVND, isFixedCost } from '@app/shared';
import type { TransactionRow } from '../data/types';

/**
 * Hai lưới an toàn khi ghi / sửa khoản chi (QC 01/12, 20 kịch bản):
 * - S17: gõ thừa số 0 (10.000.000đ thay vì 1.000.000đ) được ghi ngay → hỏi lại khi khoản lớn bất thường.
 * - S13: hai thiết bị sửa cùng một khoản thì bản sau ghi đè im lặng → `version` để phát hiện sửa trên bản cũ.
 */

/** Dưới mức này không bao giờ hỏi lại. */
export const LARGE_MIN = 1_000_000;
/** Lớn hơn bao nhiêu lần mức thường chi thì hỏi lại. */
export const LARGE_FACTOR = 5;
/** Chưa đủ lịch sử (dưới LARGE_MIN_SAMPLES khoản) thì chỉ hỏi khi từ mức này trở lên. */
export const LARGE_NO_HISTORY = 50_000_000;
export const LARGE_MIN_SAMPLES = 10;
export const LARGE_WINDOW_DAYS = 90;

/** Mức thường chi: phân vị 90 các khoản chi linh hoạt gần đây; null khi chưa đủ khoản. */
export function typicalExpense(history: TransactionRow[]): number | null {
  const xs = history.filter((t) => !t.isIncome && !isFixedCost(t.category)).map((t) => t.amount).sort((a, b) => a - b);
  if (xs.length < LARGE_MIN_SAMPLES) return null;
  return xs[Math.min(xs.length - 1, Math.floor(xs.length * 0.9))]!;
}

/** Câu hỏi lại khi khoản lớn bất thường; null khi không cần hỏi. Hoá đơn cố định (tiền nhà…) không hỏi. */
/** 35,7 → "35,7": số lần gấp, một chữ số thập phân, dấu phẩy kiểu Việt. */
const times = (x: number) => (Math.round(x * 10) / 10).toString().replace('.', ',');

export function unusualAmount(amount: number, category: string, history: TransactionRow[]): { message: string; typical: number | null } | null {
  if (amount < LARGE_MIN || isFixedCost(category)) return null;
  const typical = typicalExpense(history);
  const limit = typical === null ? LARGE_NO_HISTORY : Math.max(LARGE_MIN, typical * LARGE_FACTOR);
  if (amount < limit) return null;
  return {
    typical,
    message:
      typical === null
        ? `Khoản ${formatVND(amount)} từ ${formatVND(LARGE_NO_HISTORY)} trở lên. Bạn kiểm lại số tiền giúp mình, có thừa số 0 nào không?`
        : `Khoản ${formatVND(amount)} gấp ${times(amount / typical)} lần mức bạn thường chi (${formatVND(typical)}). Bạn chắc chứ?`,
  };
}

/** Dấu phiên bản của một khoản chi: đổi khi số tiền, danh mục, ngày, nơi chi hoặc ghi chú đổi. */
export function txVersion(t: Pick<TransactionRow, 'amount' | 'category' | 'date' | 'merchant' | 'description'>): string {
  return createHash('sha256').update(JSON.stringify([t.amount, t.category, t.date, t.merchant ?? null, t.description ?? null])).digest('base64url').slice(0, 12);
}
