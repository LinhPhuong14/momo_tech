import { extractMoneyAmounts } from '../lib/money';
import { CATEGORY_LABELS, formatShortVND, formatVND } from '@app/shared';
import type { IntentResult } from '../llm/intent';
import { recommend } from '../services/recommendation';
import { budgetSpan, type BudgetSpan } from './budgetSpan';
import type { FinanceContext } from './context';

/**
 * Nhánh gợi ý (BRIEF 3.9): câu dẫn lấy từ mẫu, không gọi LLM → nhanh, không sai số.
 * Dùng chung cho pipeline và agent (tool find_recommendations).
 */
/** Mức thấp nhất còn gợi ý được khi ngân sách đã chia theo ngày (bánh mì, cà phê, chè vẫn vừa). */
const MIN_PER_DAY = 15_000;

/**
 * `days` (tuỳ chọn): số ngày số tiền phải đủ dùng, do agent truyền; không có thì đọc từ câu người dùng
 * ("từ hôm nay tới chủ nhật", "3 ngày", "cả tuần", "tới cuối tháng"). Có khoảng nhiều ngày thì gợi ý theo
 * mức mỗi ngày = số tiền / số ngày, không coi cả số tiền là một bữa.
 */
export function recommendationReply(ctx: FinanceContext, intent: IntentResult, text: string, days?: number) {
  const catKey = intent.categoryHint ?? (intent.intentType === 'food' ? 'food' : 'shopping');
  const cat = ctx.categories.find((c) => c.key === catKey);
  const label = cat?.label ?? CATEGORY_LABELS[catKey as keyof typeof CATEGORY_LABELS] ?? 'danh mục này';

  // Ngân sách: số người dùng nêu (chia theo ngày nếu là tiền cho nhiều ngày); không nêu → phần còn lại chia đều
  // cho số ngày còn lại của kỳ.
  const derived = intent.maxBudget === null;
  const span: BudgetSpan | null =
    derived || intent.intentType === 'product'
      ? null
      : days && days >= 2
        ? { days: Math.min(days, 62), label: `${days} ngày` }
        : budgetSpan(text, ctx.today, ctx.daysLeft);
  const total = intent.maxBudget ?? 0;
  const perDay = span ? Math.floor(total / span.days / 1000) * 1000 : 0;
  const budget = span ? perDay : (intent.maxBudget ?? cat?.perDayLeft ?? 0);
  const res = recommend({ intentType: intent.intentType ?? 'food', budget, text, minBudget: span ? MIN_PER_DAY : undefined });
  const amounts = span ? [total, perDay, span.days] : [budget];

  if (res.cards.length === 0) {
    const extra = derived && cat && (cat.remaining ?? 0) <= 0 ? ` ${label} tháng này đã hết ngân sách.` : '';
    const spanNote = span ? `${formatVND(total)} cho ${span.days} ngày chỉ khoảng ${formatVND(perDay)} mỗi ngày. ` : '';
    const msg = span && perDay < MIN_PER_DAY ? 'Mức này hơi sát, thử tự nấu hoặc dời một khoản sang ngày khác nhé!' : (res.message ?? '');
    return { reply: `${spanNote}${msg}${extra}`.trim(), cards: [], budget, amounts };
  }

  const short = formatShortVND(budget);
  let intro =
    intent.intentType === 'grocery'
      ? `Với ${short} bạn có thể mua trọn bộ cho bữa ăn tự nấu:`
      : intent.intentType === 'product'
        ? `Với ${short} cho ${label}, đây là vài món đáng cân nhắc:`
        : `Với ${short} cho ${label} hôm nay, đây là một số gợi ý phù hợp:`;
  if (res.message) {
    intro = span ? `${formatVND(total)} cho ${span.days} ngày chỉ khoảng ${formatVND(perDay)} mỗi ngày. ${res.message}` : res.message;
    amounts.push(...extractMoneyAmounts(res.message));
  }
  else if (span) {
    intro = `${formatVND(total)} ${span.label}${/^\d+ ngày$/.test(span.label) ? '' : ` (${span.days} ngày)`} là khoảng ${formatVND(perDay)} mỗi ngày. Đây là gợi ý trong mức đó để cuối kỳ vẫn đủ tiền:`;
  } else if (derived) intro = `${label} còn khoảng ${formatVND(budget)} cho hôm nay. ${intro}`;
  // Cảnh báo nhẹ khi số người dùng nêu lớn hơn phần còn lại của danh mục
  if (!derived && cat?.remaining !== null && cat?.remaining !== undefined && total > cat.remaining) {
    intro += ` Lưu ý: ${label} tháng này chỉ còn ${formatVND(Math.max(0, cat.remaining))}.`;
  }
  return { reply: intro, cards: res.cards, budget, amounts };
}
