import { formatVND, isFixedCost, type SimScenario } from '@app/shared';
import { detectInstallmentAsk, itemTitle } from '../chat/installmentReply';
import type { Cycle } from '../lib/time';
import { installmentSchedule } from './installment';

/**
 * "Nếu mua laptop 15 triệu trả góp 6 tháng" trên màn Mô phỏng (QC 02/12 vòng 7, G6). Trước đây câu này thành một Hóa đơn
 * 15.000.000đ trong tháng này, mà Hóa đơn nằm ngoài phần chi linh hoạt nên dự báo không đổi và Ví nói như không có khoản nào.
 * Đúng: kỳ đầu rơi vào đầu tháng ngân sách sau (cùng lịch installmentSchedule của trả góp thật).
 * - Đang xem tháng này: dự báo không đổi, trả lời bằng lời (kỳ bao nhiêu, từ ngày nào, tháng sau còn bao nhiêu).
 * - Đang xem tháng sau: thêm kỳ đầu thành một khoản dự định ngày đầu tháng, để dự báo tháng sau tính cả kỳ đó.
 */
export type SimInstallment = { answer: string } | { scenario: SimScenario; understood: string[] };

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export function simInstallment(
  text: string,
  opts: { today: string; cycle: Cycle; target: 'current' | 'next'; /** Ngân sách các mục của tháng có kỳ đầu. */ nextBudgets: { key: string; limit: number | null }[] },
): SimInstallment | null {
  const ask = detectInstallmentAsk(text);
  if (!ask) return null;
  if (ask.tooSmall) return { answer: `Khoản ${formatVND(ask.total)} nhỏ quá để chia trả góp. Bạn thử như một khoản chi thường, vd "mua ${formatVND(ask.total)}".` };
  if (ask.months === null) return { answer: `Trả góp ${formatVND(ask.total)} trong mấy tháng? Bạn nói thêm số tháng, vd "trả góp 6 tháng", để mình tính kỳ trả.` };
  let schedule;
  try {
    schedule = installmentSchedule(ask.total, ask.months, opts.today, opts.cycle);
  } catch {
    return { answer: `Trả góp ${formatVND(ask.total)} trong ${ask.months} tháng thì mỗi kỳ nhỏ quá; bạn thử ít tháng hơn nhé.` };
  }
  const first = schedule[0]!;
  const each = schedule[1]?.amount ?? first.amount;
  const name = itemTitle(text) ?? 'món này';
  const per = first.amount === each ? `mỗi kỳ ${formatVND(each)}` : `kỳ đầu ${formatVND(first.amount)}, các kỳ sau ${formatVND(each)}`;

  if (opts.target === 'next') {
    return {
      scenario: { planned: [{ amount: first.amount, category: ask.category, date: first.due }] },
      understood: [`Kỳ trả góp ${name} ${formatVND(first.amount)} ngày ${ddmm(first.due)} (kỳ 1/${ask.months})`],
    };
  }
  const next = nextMonthLeft(first.amount, opts.nextBudgets, 'kỳ đầu');
  return {
    answer: `Trả góp ${name} ${formatVND(ask.total)} trong ${ask.months} tháng: ${per}, kỳ đầu ngày ${ddmm(first.due)} (tháng sau), nên dự báo tháng này không đổi.${next}`,
  };
}

/** Phần chi linh hoạt tháng sau còn bao nhiêu sau một khoản (câu bắt đầu bằng dấu cách); chưa có ngân sách thì rỗng. */
function nextMonthLeft(amount: number, budgets: { key: string; limit: number | null }[], what: string): string {
  const flex = budgets.filter((b) => !isFixedCost(b.key) && b.limit !== null).reduce((s, b) => s + b.limit!, 0);
  if (flex <= 0) return '';
  return amount <= flex
    ? ` Tháng sau phần chi linh hoạt còn ${formatVND(flex - amount)} (${formatVND(flex)} trừ ${what}).`
    : ` ${what[0]!.toUpperCase()}${what.slice(1)} lớn hơn cả phần chi linh hoạt tháng sau (${formatVND(flex)}).`;
}

/**
 * Khoản mua rơi vào tháng sau trên màn Mô phỏng (chỉ xem tháng này, QC vòng 7 G5):
 * - "mua tai nghe 2 triệu ngày 20" khi tháng này hết 14/12 → hỏi lại: mua trước ngày cuối tháng, hay để tháng sau;
 * - "mua tai nghe 2 triệu tháng sau" (lựa chọn thứ hai) → trả lời: dự báo tháng này không đổi, tháng sau còn bao nhiêu.
 */
export type SimLater = { clarify: { question: string; options: { label: string; text: string }[] } } | { answer: string };
const DATE_WORDS = /(ngày|ngay)\s*\d{1,2}(\s*[/-]\s*\d{1,2})?|\b\d{1,2}\s*[/-]\s*\d{1,2}\b/i;

export function simLater(
  text: string,
  opts: { late: string | null; nextMonth: boolean; amount: number | null; cut: boolean; end: string; nextStart: string; nextBudgets: { key: string; limit: number | null }[] },
): SimLater | null {
  if (opts.cut || !opts.amount) return null;
  if (opts.late) {
    const last = ddmm(opts.end);
    return {
      clarify: {
        question: `Ngày ${ddmm(opts.late)} đã sang tháng sau (tháng này hết ${last}). Bạn muốn tính như mua trước ${last}, hay để tháng sau?`,
        options: [
          { label: `Mua trước ${last}`, text: text.replace(DATE_WORDS, `ngày ${Number(opts.end.slice(8, 10))}`) },
          { label: 'Để tháng sau', text: text.replace(DATE_WORDS, 'tháng sau') },
        ],
      },
    };
  }
  if (!opts.nextMonth) return null;
  return {
    answer: `Mua ${formatVND(opts.amount)} vào tháng sau (từ ${ddmm(opts.nextStart)}) thì dự báo tháng này không đổi.${nextMonthLeft(opts.amount, opts.nextBudgets, 'khoản này')}`,
  };
}
