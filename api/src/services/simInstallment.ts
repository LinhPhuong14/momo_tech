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
  const flex = opts.nextBudgets.filter((b) => !isFixedCost(b.key) && b.limit !== null).reduce((s, b) => s + b.limit!, 0);
  const next =
    flex > 0
      ? first.amount <= flex
        ? ` Tháng sau phần chi linh hoạt còn ${formatVND(flex - first.amount)} (${formatVND(flex)} trừ kỳ đầu). Chọn Tháng sau ở trên để xem dự báo có kỳ này.`
        : ` Kỳ đầu lớn hơn cả phần chi linh hoạt tháng sau (${formatVND(flex)}), nên chọn nhiều tháng hơn.`
      : '';
  return {
    answer: `Trả góp ${name} ${formatVND(ask.total)} trong ${ask.months} tháng: ${per}, kỳ đầu ngày ${ddmm(first.due)} (tháng sau), nên dự báo tháng này không đổi.${next}`,
  };
}
