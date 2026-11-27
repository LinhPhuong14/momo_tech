import { extractMoneyAmounts } from '../lib/money';

/**
 * Chống bịa số (US-06 rule 9): mọi số tiền trong câu trả lời phải khớp 1 số được phép.
 * Cho phép làm tròn nhẹ ("khoảng 1,76 triệu") trong ±max(1.000đ, 1%).
 */
export function checkNumbers(reply: string, allowed: number[]): { ok: boolean; unknown: number[] } {
  const found = extractMoneyAmounts(reply);
  const unknown = found.filter(
    (x) => !allowed.some((a) => Math.abs(x - a) <= Math.max(1000, Math.abs(a) * 0.01)),
  );
  return { ok: unknown.length === 0, unknown };
}
