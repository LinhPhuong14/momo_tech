import { formatVND, type RecommendationCard } from '@app/shared';
import { parseMoney } from '../lib/money';
import { MEAL_COOK, MEAL_NOT_PLAN, MEAL_PAST, mealPlanShape, mealText } from '../lib/mealAsk';
import { normalizeVN } from '../lib/text';
import { MEAL_LABELS, planMeals, type MealPlan } from '../services/mealPlan';
import { catalogCard, withVouchers } from '../services/recommendation';
import { isSpendStatement } from '../services/txChange';
import { budgetSpan, type BudgetSpan } from './budgetSpan';
import type { FinanceContext } from './context';

/**
 * "Lên kế hoạch ăn uống một ngày", "thực đơn 3 bữa hôm nay với 150k", "cả ngày nên ăn gì": người dùng muốn ba bữa
 * sáng, trưa, tối vừa ngân sách ngày, không phải danh sách món rời (lỗi UAT 01/12: trợ lý chỉ gợi ý một món).
 * Câu trả lời và thẻ do code soạn (services/mealPlan.ts), không qua LLM. Dùng chung cho router và tool plan_meals.
 */

/** Chưa đặt hạn mức Ăn uống và không nêu số tiền: lên kế hoạch ở mức vừa phải cho một người một ngày. */
export const DEFAULT_DAY_BUDGET = 150_000;

export function isMealPlanAsk(message: string): boolean {
  const shape = mealPlanShape(normalizeVN(message));
  if (!shape.plan || shape.cook) return false;
  // "Ăn uống cả ngày hết 200k" là kể chi, không phải hỏi
  return shape.strong || !isSpendStatement(message);
}

/**
 * Bộ phân loại (LLM) đã xếp là gợi ý ăn uống: chỉ cần câu nhắc kế hoạch / nhiều bữa là đủ để trả kế hoạch ba bữa
 * thay vì danh sách món rời (đường dự phòng khi không có agent).
 */
export function mentionsMealPlan(message: string): boolean {
  const n = mealText(normalizeVN(message));
  return !MEAL_NOT_PLAN.test(n) && !MEAL_COOK.test(n) && !MEAL_PAST.test(n) && /\b(ke hoach|thuc don|lich an|(3|ba) bua|cac bua|ca ngay|sang trua)\b/.test(n);
}

const NUM_WORDS: Record<string, number> = { hai: 2, ba: 3, bon: 4, nam: 5, sau: 6 };

/** Số người ăn ("cho 2 người", "ba người"); mặc định 1. */
function peopleOf(n: string): number {
  const m = n.match(/\b(\d{1,2}|hai|ba|bon|nam|sau) nguoi\b/);
  if (!m) return 1;
  const v = NUM_WORDS[m[1]!] ?? Number(m[1]);
  return Number.isFinite(v) && v >= 1 ? Math.min(v, 10) : 1;
}

export interface MealPlanOptions {
  /** Số tiền người dùng nêu (agent truyền); không có thì đọc từ câu. */
  budget?: number;
  /** Số ngày số tiền phải đủ dùng (agent truyền); không có thì đọc từ câu ("cả tuần", "3 ngày"). */
  days?: number;
  /** Số người ăn (agent truyền); không có thì đọc từ câu. */
  people?: number;
  /** Món vừa gợi ý mà người dùng muốn đổi. */
  avoid?: string[];
  /** Không ăn cay (agent truyền khi người dùng đã nói ở lượt trước). */
  notSpicy?: boolean;
}

export interface MealPlanReply {
  reply: string;
  cards: RecommendationCard[];
  /** Mọi số tiền xuất hiện trong câu trả lời (cho number guard). */
  amounts: number[];
}

const floor1k = (v: number) => Math.floor(v / 1000) * 1000;
const names = (p: MealPlan) => p.meals.map((m) => `${m.slot === 'breakfast' ? 'sáng' : m.slot === 'lunch' ? 'trưa' : 'tối'} ${m.item.name}`).join(', ');

export function mealPlanReply(ctx: FinanceContext, text: string, opts: MealPlanOptions = {}): MealPlanReply {
  const n = normalizeVN(text);
  const cat = ctx.categories.find((c) => c.key === 'food');
  const label = cat?.label ?? 'Ăn uống';
  const stated = opts.budget ?? parseMoney(text);
  const people = opts.people ?? peopleOf(n);
  const tomorrow = /(?<!pho )\b(ngay mai|mai)\b/.test(n);

  // Ngân sách ngày: số người dùng nêu (chia theo ngày nếu là tiền cho nhiều ngày); không nêu → phần còn lại của Ăn uống
  // chia đều cho số ngày còn lại của kỳ; chưa đặt hạn mức → mức vừa phải.
  let span: BudgetSpan | null = null;
  let day: number;
  let source: 'stated' | 'derived' | 'default';
  if (stated !== null && stated > 0) {
    span = opts.days && opts.days >= 2 ? { days: Math.min(opts.days, 62), label: `${opts.days} ngày` } : opts.days === 1 ? null : budgetSpan(text, ctx.today, ctx.daysLeft);
    day = span ? floor1k(stated / span.days) : stated;
    source = 'stated';
  } else if (cat && cat.limit !== null) {
    day = cat.perDayLeft ?? 0;
    source = 'derived';
  } else {
    day = DEFAULT_DAY_BUDGET;
    source = 'default';
  }
  const per = people > 1 ? floor1k(day / people) : day;
  const amounts = [day, per, ...(stated ? [stated] : []), ...(span ? [span.days] : []), ...(people > 1 ? [people] : [])];

  const head =
    source === 'stated'
      ? span
        ? `${formatVND(stated!)} ${span.label} là ${formatVND(day)} mỗi ngày.`
        : ''
      : source === 'derived'
        ? `${label} còn ${formatVND(day)} cho ${tomorrow ? 'ngày mai' : 'hôm nay'}.`
        : `${label} chưa đặt ngân sách nên mình lên ở mức vừa phải.`;
  const perNote = people > 1 ? ` Chia cho ${people} người là ${formatVND(per)} mỗi người.` : '';
  const overNote =
    source === 'stated' && cat?.remaining !== null && cat?.remaining !== undefined && stated! > cat.remaining
      ? ` Lưu ý: ${label} tháng này chỉ còn ${formatVND(Math.max(0, cat.remaining))}.`
      : '';
  if (overNote) amounts.push(Math.max(0, cat!.remaining!));
  const each = people > 1 ? ' mỗi người' : '';

  if (source === 'derived' && day <= 0) {
    return {
      reply: `${label} tháng này đã hết ngân sách nên mình chưa lên kế hoạch gọi món được. Bạn thử tự nấu, hoặc chuyển bớt tiền từ mục còn dư sang ${label} nhé.`,
      cards: [],
      amounts,
    };
  }

  const res = planMeals({ budget: per, text, avoid: opts.avoid, notSpicy: opts.notSpicy });
  if (res.fit === 'none' || !res.plan) {
    const low = res.cheapest?.totalMin ?? 0;
    if (low) amounts.push(low);
    const lead =
      source === 'derived'
        ? `${label} chỉ còn ${formatVND(day)} cho ${tomorrow ? 'ngày mai' : 'hôm nay'}${people > 1 ? `, ${formatVND(per)} mỗi người` : ''}, chưa đủ`
        : `${head}${perNote} ${head || perNote ? 'Mức này' : formatVND(per)} chưa đủ`;
    return {
      reply: `${lead} cho 3 bữa gọi món: 3 bữa rẻ nhất cũng cần ${formatVND(low)}${each}. Bạn thử tự nấu một hai bữa, hoặc chuyển bớt tiền từ mục còn dư sang ${label} nhé.${overNote}`.replace(/\s+/g, ' ').trim(),
      cards: [],
      amounts,
    };
  }

  const plan = res.plan;
  amounts.push(plan.total, plan.totalMin, ...plan.meals.flatMap((m) => [m.price, m.min]));
  const cards = withVouchers(
    plan.meals.map((m) => ({ ...catalogCard(m.item), meal: MEAL_LABELS[m.slot] })),
    'food',
  );
  const body =
    res.fit === 'within'
      ? `Kế hoạch 3 bữa ${tomorrow ? 'ngày mai' : 'hôm nay'}: ${names(plan)}. Tổng tối đa ${formatVND(plan.total)}${each}${source === 'default' ? '' : `, vừa mức ${formatVND(per)}`}.`
      : `${head || perNote ? 'Mức này' : `Mức ${formatVND(per)}${each}`} hơi sát cho 3 bữa gọi món. Kế hoạch tiết kiệm nhất: ${names(plan)}, tổng từ ${formatVND(plan.totalMin)} đến ${formatVND(plan.total)}${each} tuỳ quán. Chọn quán giá thấp thì vừa; muốn chắc đủ thì tự nấu một bữa.`;
  return { reply: `${head}${perNote} ${body}${overNote}`.replace(/\s+/g, ' ').trim(), cards, amounts };
}
