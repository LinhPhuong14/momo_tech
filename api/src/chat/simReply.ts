import { CATEGORY_LABELS, formatVND, isFixedCost, simSummary, type CategoryKey, type SimSummary } from '@app/shared';
import type { Repo } from '../data/types';
import { categoryFromText, SIM_FORECAST, SIM_WHATIF } from '../llm/intent';
import { parseMoney } from '../lib/money';
import { normalizeVN } from '../lib/text';
import { addDays, cycleOf, todayVN } from '../lib/time';
import { buildSimModel, HISTORY_DAYS } from '../services/spendSim';

/**
 * Câu "nếu chi thêm X thì sao" và "dự báo cuối tháng" (QC 30/11: CHAT-whatif, CHAT-forecast): trả lời bằng chính bộ
 * mô phỏng của màn Mô phỏng (`simSummary`), không trả số dư tĩnh. Số liệu do code tính, chạy cả khi không có LLM.
 */
export type SimAsk = 'whatif' | 'forecast';

export function detectSimAsk(message: string): SimAsk | null {
  const n = normalizeVN(message);
  if (SIM_WHATIF.test(n) && parseMoney(message) !== null) return 'whatif';
  if (SIM_FORECAST.test(n)) return 'forecast';
  return null;
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export async function simReply(repo: Repo, userId: string, ask: SimAsk, message: string): Promise<{ reply: string; amounts: number[] }> {
  const today = todayVN();
  const cycle = cycleOf(await repo.getPayday(userId));
  const [budgets, txns] = await Promise.all([repo.listBudgets(userId, cycle.of(today)), repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today)]);
  const model = buildSimModel({ userId, today, cycle, budgets, txns, target: 'current' });
  const base = simSummary(model);
  // Mô phỏng so với ngân sách đã trừ hóa đơn cố định: nói rõ phép trừ để không lệch với số ngân sách ở Tổng quan (Linh 02/12)
  const totalBudget = budgets.reduce((t, b) => t + (b.limit ?? 0), 0);
  const fixedBudget = budgets.filter((b) => isFixedCost(b.key)).reduce((t, b) => t + (b.limit ?? 0), 0);
  const budgetNote =
    fixedBudget > 0
      ? `${formatVND(base.flexibleBudget ?? 0)} (tổng ${formatVND(totalBudget)} trừ ${formatVND(fixedBudget)} hóa đơn cố định)`
      : formatVND(base.flexibleBudget ?? 0);
  // Mốc dữ liệu mô phỏng dựa vào, nói rõ ngày thay cho "mấy ngày qua" (Linh 02/12: bỏ từ bất định)
  const since = txns.filter((t) => !t.isIncome).reduce((m, t) => (t.date < m ? t.date : m), today);
  if (base.flexibleBudget === null) {
    return { reply: 'Bạn chưa đặt ngân sách tháng này nên Ví chưa dự báo được. Đặt ngân sách cho vài mục chi rồi hỏi lại nhé.', amounts: [] };
  }
  // Câu đầu trả lời thẳng "đủ / chưa đủ"; không dùng "ngân sách linh hoạt", "khả năng giữ trong ngân sách" (QC 01/12, AG-010, AG-040)
  const verdict = (s: SimSummary) => {
    const left = s.savingsAmount ?? 0;
    if (left < 0) return `vượt ${formatVND(-left)}`;
    return `còn dư ${formatVND(left)}`;
  };
  const chance = (p: number | null) => {
    if (p === null) return '';
    if (p < 0.05) return ' Gần như chắc chắn sẽ vượt nếu không bớt chi.';
    if (p < 0.35) return ' Nhiều khả năng sẽ vượt.';
    if (p < 0.65) return ' Khá sát, bạn nên chi chậm lại một chút.';
    return '';
  };

  if (ask === 'forecast') {
    const left = base.savingsAmount ?? 0;
    return {
      reply:
        `${left < 0 ? 'Chưa đủ.' : 'Đủ.'} Theo các khoản bạn đã chi từ ${ddmm(since)} tới nay, tới hết ${ddmm(base.periodEnd)} bạn sẽ chi ${formatVND(base.projectedSpend)}, ngân sách chi tiêu là ${budgetNote}, tức là ${verdict(base)}.` +
        chance(base.keepWithinProb) +
        (left < 0 ? ' Bạn muốn thử bớt chi ở màn Mô phỏng không?' : ''),
      amounts: [base.projectedSpend, base.flexibleBudget, Math.abs(base.savingsAmount ?? 0), base.spentSoFar],
    };
  }

  const amount = parseMoney(message)!;
  const cat: CategoryKey = categoryFromText(normalizeVN(message)) ?? 'shopping';
  // Mô phỏng chỉ nhận khoản dự định từ ngày mai (hôm nay đã tính theo số thật), nên khoản đặt vào "hôm nay" bị bỏ qua và
  // câu trả lời ra "cuối kỳ chi X (thay vì X)". Đặt vào ngày đầu tiên còn mô phỏng; ngày cuối kỳ thì cộng thẳng vào dự báo.
  const when = model.future[0]?.date;
  const withIt: SimSummary = when
    ? simSummary(model, { planned: [{ amount, category: cat, date: when, label: 'Khoản đang tính' }] })
    : { ...base, projectedSpend: base.projectedSpend + amount, savingsAmount: base.savingsAmount === null ? null : base.savingsAmount - amount, keepWithinProb: null };
  const label = CATEGORY_LABELS[cat as keyof typeof CATEGORY_LABELS] ?? 'Mua sắm';
  return {
    reply:
      `Nếu chi thêm ${formatVND(amount)} cho ${label}, cuối tháng bạn sẽ chi ${formatVND(withIt.projectedSpend)} (thay vì ${formatVND(base.projectedSpend)}), ngân sách chi tiêu là ${budgetNote}, tức là ${verdict(withIt)}.` +
      chance(withIt.keepWithinProb),
    amounts: [amount, withIt.projectedSpend, base.projectedSpend, Math.abs(withIt.savingsAmount ?? 0), base.flexibleBudget],
  };
}
