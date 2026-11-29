import { CATEGORY_LABELS, formatShortVND, formatVND } from '@app/shared';
import type { IntentResult } from '../llm/intent';
import { recommend } from '../services/recommendation';
import type { FinanceContext } from './context';

/**
 * Nhánh gợi ý (BRIEF 3.9): câu dẫn lấy từ mẫu, không gọi LLM → nhanh, không sai số.
 * Dùng chung cho pipeline và agent (tool find_recommendations).
 */
export function recommendationReply(ctx: FinanceContext, intent: IntentResult, text: string) {
  const catKey = intent.categoryHint ?? (intent.intentType === 'food' ? 'food' : 'shopping');
  const cat = ctx.categories.find((c) => c.key === catKey);
  const label = cat?.label ?? CATEGORY_LABELS[catKey as keyof typeof CATEGORY_LABELS] ?? 'danh mục này';

  // Ngân sách: số người dùng nêu; nếu không nêu → phần còn lại chia đều cho số ngày còn lại.
  const derived = intent.maxBudget === null;
  const budget = intent.maxBudget ?? cat?.perDayLeft ?? 0;
  const res = recommend({ intentType: intent.intentType ?? 'food', budget, text });

  if (res.cards.length === 0) {
    const extra = derived && cat && (cat.remaining ?? 0) <= 0 ? ` ${label} tháng này đã hết ngân sách.` : '';
    return { reply: `${res.message ?? ''}${extra}`.trim(), cards: [], budget };
  }

  const short = formatShortVND(budget);
  let intro =
    intent.intentType === 'grocery'
      ? `Với ${short} bạn có thể mua trọn bộ cho bữa ăn tự nấu:`
      : intent.intentType === 'product'
        ? `Với ${short} cho ${label}, đây là vài món đáng cân nhắc:`
        : `Với ${short} cho ${label} hôm nay, đây là một số gợi ý phù hợp:`;
  if (derived) intro = `${label} còn khoảng ${formatVND(budget)} cho hôm nay. ${intro}`;
  // Cảnh báo nhẹ khi số người dùng nêu lớn hơn phần còn lại của danh mục
  if (!derived && cat?.remaining !== null && cat?.remaining !== undefined && budget > cat.remaining) {
    intro += ` Lưu ý: ${label} tháng này chỉ còn ${formatVND(Math.max(0, cat.remaining))}.`;
  }
  return { reply: intro, cards: res.cards, budget };
}
