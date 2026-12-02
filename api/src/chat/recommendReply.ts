import { extractMoneyAmounts } from '../lib/money';
import { CATEGORY_LABELS, formatShortVND, formatVND, isFixedCost } from '@app/shared';
import { normalizeVN } from '../lib/text';
import type { IntentResult } from '../llm/intent';
import { cheapestFood, recommend } from '../services/recommendation';
import { budgetSpan, type BudgetSpan } from './budgetSpan';
import { recommendProducts, shoppingReply } from './shoppingPlan';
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
 * Mức chi Ăn uống cho một ngày khi người dùng không nêu số: phần chi linh hoạt còn lại chia đều cho số ngày còn lại
 * (cùng số "Mỗi ngày còn chi được" trên Tổng quan), không vượt phần Ăn uống còn lại. Kế hoạch 3 bữa dùng mức này.
 */
export function dayFoodBudget(ctx: FinanceContext, cat: FinanceContext['categories'][number] | undefined): number | null {
  if (!cat || cat.remaining === null) return null;
  const flexLeft = ctx.categories.filter((c) => !isFixedCost(c.key) && c.remaining !== null).reduce((s, c) => s + Math.max(0, c.remaining!), 0);
  return Math.max(0, Math.min(Math.floor(flexLeft / Math.max(1, ctx.daysLeft) / 1000) * 1000, Math.floor(cat.remaining / 1000) * 1000));
}

/** Một ngày ba bữa: khi chỉ biết mức cả ngày, mỗi món gợi ý không quá một phần ba (Linh 02/12: 66.000đ/ngày mà gợi ý món 66.000đ). */
export const MEALS_PER_DAY = 3;

/**
 * `days` (tuỳ chọn): số ngày số tiền phải đủ dùng, do agent truyền; không có thì đọc từ câu người dùng
 * ("từ hôm nay tới chủ nhật", "3 ngày", "cả tuần", "tới cuối tháng"). Có khoảng nhiều ngày thì gợi ý theo
 * mức mỗi ngày = số tiền / số ngày, không coi cả số tiền là một bữa.
 */
/**
 * Câu dẫn combo đi chợ. "Bữa cơm 3 món" là ba món ăn (mặn, rau, canh), còn combo mẫu là gói nguyên liệu: nói rõ để người
 * dùng không hiểu nhầm combo "3 món" là đủ ba món ăn.
 */
function groceryIntro(short: string, text: string, card?: { price_max: number | null; combo_items?: { name: string }[] }): string {
  const want = /\b(\d|hai|ba|bon|nam)\s+mon\b/.exec(normalizeVN(text));
  if (!want || !card?.combo_items) return `Với ${short} bạn có thể mua trọn bộ cho bữa ăn tự nấu:`;
  return `Danh sách mẫu của Ví có gói nguyên liệu đi chợ, chưa có thực đơn đủ từng món (mặn, rau, canh). Gói dưới đây ${formatVND(card.price_max ?? 0)}, gồm ${card.combo_items.length} nguyên liệu, vừa ${short}:`;
}

export function recommendationReply(ctx: FinanceContext, intent: IntentResult, text: string, days?: number) {
  const catKey = intent.categoryHint ?? (intent.intentType === 'food' ? 'food' : 'shopping');
  const cat = ctx.categories.find((c) => c.key === catKey);
  const label = cat?.label ?? CATEGORY_LABELS[catKey as keyof typeof CATEGORY_LABELS] ?? 'mục chi này';

  // Mua sắm: kế hoạch chi trước (còn bao nhiêu, mua tới mức nêu thì còn lại bao nhiêu, vượt thì bù từ đâu), rồi mới đưa món
  if (intent.intentType === 'product') {
    const plan = shoppingReply(ctx, cat, intent.maxBudget, recommendProducts(text));
    if (plan) return plan;
  }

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
  const isFood = (intent.intentType ?? 'food') === 'food';
  const perDay = span ? Math.floor(total / span.days / 1000) * 1000 : 0;
  // Món ăn: mức cả ngày chia ba bữa; mua sắm, đi chợ thì giữ mức cả ngày
  const perMeal = span && isFood ? Math.floor(perDay / MEALS_PER_DAY / 1000) * 1000 : 0;
  const meal = derived && isFood ? mealBudget(ctx, cat) : null;
  // Số nêu lớn hơn phần còn lại của mục thì gợi ý theo phần còn lại, và nói rõ (không chỉ thêm một câu lưu ý)
  const left = cat?.remaining !== null && cat?.remaining !== undefined ? Math.max(0, Math.floor(cat.remaining / 1000) * 1000) : null;
  const capped = !derived && !span && left !== null && intent.intentType !== 'product' && total > left && left > 0;
  // Bị giới hạn theo phần còn lại: một món vẫn là một bữa, nên lấy mức một bữa (cùng meal_cap), không lấy cả phần còn lại
  const cappedMeal = capped && isFood ? Math.min(left!, mealBudget(ctx, cat) ?? left!) : null;
  const budget = span ? (perMeal || perDay) : capped ? (cappedMeal ?? left!) : (intent.maxBudget ?? meal ?? cat?.perDayLeft ?? 0);
  const res = recommend({ intentType: intent.intentType ?? 'food', budget, text, minBudget: span ? MIN_PER_DAY : undefined });
  const amounts = span ? [total, perDay, span.days, ...(perMeal ? [perMeal, MEALS_PER_DAY] : [])] : capped ? [total, left!, budget] : [budget];
  const perMealNote = perMeal ? ` Mỗi ngày ${MEALS_PER_DAY} bữa thì mỗi bữa ${formatVND(perMeal)}.` : '';
  // Cùng một cách gọi khoảng ngày ở mọi nhánh: "210.000đ từ hôm nay tới Chủ nhật (7 ngày)", "1.000.000đ cho 15 ngày"
  const spanText = span ? (/^\d+ ngày$/.test(span.label) ? `${formatVND(total)} cho ${span.label}` : `${formatVND(total)} ${span.label} (${span.days} ngày)`) : '';

  // Mức một bữa thấp tới mức không món nào có giá tối đa dưới mức: đưa món rẻ nhất có quán bán trong mức, nói rõ khoảng giá
  if (res.cards.length === 0 && perMeal > 0) {
    const cheap = cheapestFood(perMeal, text);
    if (cheap) {
      const reply = `${spanText} là ${formatVND(perDay)} mỗi ngày.${perMealNote} Chưa có món nào chắc chắn dưới mức này, nhưng các món dưới đây có quán bán từ ${formatVND(cheap.min)} (quán đắt nhất tới ${formatVND(cheap.max)}). Chọn quán giá thấp thì vừa; muốn chắc đủ thì tự nấu một bữa.`;
      return { reply, cards: cheap.cards, budget, amounts: [...amounts, cheap.min, cheap.max] };
    }
  }

  if (res.cards.length === 0) {
    const extra = derived && cat && (cat.remaining ?? 0) <= 0 ? ` ${label} tháng này đã hết ngân sách.` : '';
    const spanNote = span ? `${spanText} là ${formatVND(perDay)} mỗi ngày.${perMealNote} ` : '';
    const msg = span && perDay < MIN_PER_DAY ? `Dưới ${formatVND(MIN_PER_DAY)} mỗi ngày thì chưa có món nào vừa, thử tự nấu hoặc dời một khoản sang ngày khác nhé!` : (res.message ?? '');
    if (span && perDay < MIN_PER_DAY) amounts.push(MIN_PER_DAY);
    return { reply: `${spanNote}${msg}${extra}`.trim(), cards: [], budget, amounts };
  }

  const short = formatShortVND(budget);
  let intro =
    intent.intentType === 'grocery'
      ? groceryIntro(short, text, res.cards[0])
      : intent.intentType === 'product'
        ? `Với ${short} cho ${label}, đây là vài món đáng cân nhắc:`
        : `Với ${short} cho ${label} hôm nay, đây là một số gợi ý phù hợp:`;
  if (res.message) {
    intro = span ? `${spanText} là ${formatVND(perDay)} mỗi ngày.${perMealNote} ${res.message}` : res.message;
    amounts.push(...extractMoneyAmounts(res.message));
  }
  else if (span) {
    intro = `${spanText} là ${formatVND(perDay)} mỗi ngày.${perMealNote} Đây là gợi ý trong mức đó để cuối tháng vẫn đủ tiền:`;
  } else if (capped) {
    intro =
      cappedMeal !== null && cappedMeal < left!
        ? `${label} tháng này chỉ còn ${formatVND(left!)}, nên mình gợi ý món dưới ${formatVND(budget)} cho một bữa:`
        : `${label} tháng này chỉ còn ${formatVND(left!)}, nên mình gợi ý trong mức đó thay vì ${formatVND(total)}:`;
  } else if (meal !== null && cat?.remaining !== null && cat?.remaining !== undefined) {
    intro = `${label} còn ${formatVND(cat.remaining)} cho ${ctx.daysLeft} ngày. Đây là món dưới ${formatVND(budget)} cho một bữa:`;
    amounts.push(cat.remaining);
  } else if (derived) intro = `${label} còn ${formatVND(budget)} cho hôm nay. ${intro}`;
  // Cảnh báo nhẹ khi số người dùng nêu lớn hơn phần còn lại của danh mục
  if (!derived && !capped && cat?.remaining !== null && cat?.remaining !== undefined && total > cat.remaining) {
    intro += ` Lưu ý: ${label} tháng này chỉ còn ${formatVND(Math.max(0, cat.remaining))}.`;
  }
  return { reply: intro, cards: res.cards, budget, amounts };
}
