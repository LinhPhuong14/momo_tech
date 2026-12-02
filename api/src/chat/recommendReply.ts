import { extractMoneyAmounts } from '../lib/money';
import { CATEGORY_LABELS, formatShortVND, formatVND, isFixedCost } from '@app/shared';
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

/** Một bữa: nửa mức chi linh hoạt mỗi ngày, trong khoảng 30.000đ đến 80.000đ. */
const MEAL_MIN = 30_000;
const MEAL_MAX = 80_000;

/**
 * Hỏi "gợi ý ăn gì" mà không nêu số tiền: lấy mức một bữa hợp lý, không lấy phần còn lại của Ăn uống chia đều cho số ngày
 * (QC 02/12 P0 #1: chip mặc định bị từ chối vì 240.000đ / 13 ngày = 18.000đ). Mức một bữa = nửa phần chi linh hoạt còn lại
 * mỗi ngày (mọi mục trừ hóa đơn cố định), trong khoảng 30.000đ đến 80.000đ, không vượt phần Ăn uống còn lại.
 * Ăn uống đã hết ngân sách thì null (giữ câu báo hết như cũ).
 */
export function mealBudget(ctx: FinanceContext, cat: FinanceContext['categories'][number] | undefined): number | null {
  if (!cat || cat.remaining === null || cat.remaining < MEAL_MIN) return null;
  const flexLeft = ctx.categories.filter((c) => !isFixedCost(c.key) && c.remaining !== null).reduce((s, c) => s + Math.max(0, c.remaining!), 0);
  const perDay = flexLeft / Math.max(1, ctx.daysLeft);
  const meal = Math.min(MEAL_MAX, Math.max(MEAL_MIN, Math.floor(perDay / 2 / 1000) * 1000));
  return Math.min(meal, Math.floor(cat.remaining / 1000) * 1000);
}

/**
 * `days` (tuỳ chọn): số ngày số tiền phải đủ dùng, do agent truyền; không có thì đọc từ câu người dùng
 * ("từ hôm nay tới chủ nhật", "3 ngày", "cả tuần", "tới cuối tháng"). Có khoảng nhiều ngày thì gợi ý theo
 * mức mỗi ngày = số tiền / số ngày, không coi cả số tiền là một bữa.
 */
export function recommendationReply(ctx: FinanceContext, intent: IntentResult, text: string, days?: number) {
  const catKey = intent.categoryHint ?? (intent.intentType === 'food' ? 'food' : 'shopping');
  const cat = ctx.categories.find((c) => c.key === catKey);
  const label = cat?.label ?? CATEGORY_LABELS[catKey as keyof typeof CATEGORY_LABELS] ?? 'mục chi này';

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
  const meal = derived && (intent.intentType ?? 'food') === 'food' ? mealBudget(ctx, cat) : null;
  const budget = span ? perDay : (intent.maxBudget ?? meal ?? cat?.perDayLeft ?? 0);
  const res = recommend({ intentType: intent.intentType ?? 'food', budget, text, minBudget: span ? MIN_PER_DAY : undefined });
  const amounts = span ? [total, perDay, span.days] : [budget];

  if (res.cards.length === 0) {
    const extra = derived && cat && (cat.remaining ?? 0) <= 0 ? ` ${label} tháng này đã hết ngân sách.` : '';
    const spanNote = span ? `${formatVND(total)} cho ${span.days} ngày là ${formatVND(perDay)} mỗi ngày. ` : '';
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
    intro = span ? `${formatVND(total)} cho ${span.days} ngày là ${formatVND(perDay)} mỗi ngày. ${res.message}` : res.message;
    amounts.push(...extractMoneyAmounts(res.message));
  }
  else if (span) {
    intro = `${formatVND(total)} ${span.label}${/^\d+ ngày$/.test(span.label) ? '' : ` (${span.days} ngày)`} là ${formatVND(perDay)} mỗi ngày. Đây là gợi ý trong mức đó để cuối tháng vẫn đủ tiền:`;
  } else if (meal !== null && cat?.remaining !== null && cat?.remaining !== undefined) {
    intro = `${label} còn ${formatVND(cat.remaining)} cho ${ctx.daysLeft} ngày. Đây là món dưới ${formatVND(budget)} cho một bữa:`;
    amounts.push(cat.remaining);
  } else if (derived) intro = `${label} còn ${formatVND(budget)} cho hôm nay. ${intro}`;
  // Cảnh báo nhẹ khi số người dùng nêu lớn hơn phần còn lại của danh mục
  if (!derived && cat?.remaining !== null && cat?.remaining !== undefined && total > cat.remaining) {
    intro += ` Lưu ý: ${label} tháng này chỉ còn ${formatVND(Math.max(0, cat.remaining))}.`;
  }
  return { reply: intro, cards: res.cards, budget, amounts };
}
