import { formatVND, type RecommendationCard } from '@app/shared';
import { parseMoney } from '../lib/money';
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

const MULTI_MEAL = String.raw`(ca ngay|mot ngay|1 ngay|ca 3 bua|3 bua|ba bua|cac bua|moi bua|tung bua|(bua )?sang (va )?(bua )?trua (va )?(bua )?(chieu (va )?)?(bua )?toi)`;
const ASK_FOOD = String.raw`(an gi|an uong the nao|an uong sao|an uong ra sao|an the nao|an sao|nen an|goi y|sap xep|xep|chon mon|len lich)`;

/** Chữ chỉ có nghĩa là xin kế hoạch ăn uống: "lên kế hoạch ăn uống", "lập kế hoạch cho các bữa ăn", "thực đơn". */
const PLAN_WORDS: RegExp[] = [
  /\b(ke hoach|lich an|lich trinh an|plan)( cho)?( viec)? (an uong|an|bua an|cac bua|ba bua|3 bua|do an|mon an|com nuoc)\b/,
  /\bthuc don\b/,
  /\bmeal ?plan\b/,
  /\bmenu\b.{0,20}\b(an|bua|ngay)\b/,
];
/** Hỏi ăn gì cho nhiều bữa / cả ngày: "cả ngày nên ăn gì", "sắp xếp bữa sáng, trưa, tối". Dễ trùng câu kể chi hơn. */
const MULTI_MEAL_ASK: RegExp[] = [
  new RegExp(String.raw`\b${ASK_FOOD}\b.{0,30}\b${MULTI_MEAL}\b`),
  new RegExp(String.raw`\b${MULTI_MEAL}\b.{0,30}\b${ASK_FOOD}\b`),
  // "mai muốn ăn ba bữa đàng hoàng"
  /\b(muon|can|phai|nen|de) an (du |ca )?(3|ba) bua\b/,
];
/** Câu về chuyện đã qua ("hôm qua ăn 3 bữa…") không phải xin kế hoạch. */
const PAST = /\b(hom qua|hom kia|tuan truoc|thang truoc|ky truoc|vua roi|luc nay)\b/;
/** Hỏi tiền đã chi ("hôm qua 3 bữa ăn hết bao nhiêu") hay tự nấu, đi chợ (gợi ý combo nấu ăn như cũ): không phải xin kế hoạch gọi món. */
const NOT_PLAN = /\b(da chi|da tieu|het bao nhieu|ton bao nhieu|chi bao nhieu|tieu bao nhieu|chi het|tieu het|tu nau|nau an|nau com|di cho)\b/;

export function isMealPlanAsk(message: string): boolean {
  const n = normalizeVN(message).replace(/[,;.!?…]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n || NOT_PLAN.test(n)) return false;
  if (PLAN_WORDS.some((re) => re.test(n))) return true;
  // "Ăn uống cả ngày hết 200k" là kể chi, không phải hỏi
  return MULTI_MEAL_ASK.some((re) => re.test(n)) && !PAST.test(n) && !isSpendStatement(message);
}

/**
 * Bộ phân loại (LLM) đã xếp là gợi ý ăn uống: chỉ cần câu nhắc kế hoạch / nhiều bữa là đủ để trả kế hoạch ba bữa
 * thay vì danh sách món rời (đường dự phòng khi không có agent).
 */
export function mentionsMealPlan(message: string): boolean {
  const n = normalizeVN(message).replace(/[,;.!?…]+/g, ' ').replace(/\s+/g, ' ').trim();
  return !NOT_PLAN.test(n) && !PAST.test(n) && /\b(ke hoach|thuc don|lich an|(3|ba) bua|cac bua|ca ngay|sang trua)\b/.test(n);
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
        ? `${formatVND(stated!)} ${span.label} là khoảng ${formatVND(day)} mỗi ngày.`
        : ''
      : source === 'derived'
        ? `${label} còn khoảng ${formatVND(day)} cho ${tomorrow ? 'ngày mai' : 'hôm nay'}.`
        : `${label} chưa đặt hạn mức nên mình lên ở mức vừa phải.`;
  const perNote = people > 1 ? ` Chia cho ${people} người là khoảng ${formatVND(per)} mỗi người.` : '';
  const overNote =
    source === 'stated' && cat?.remaining !== null && cat?.remaining !== undefined && stated! > cat.remaining
      ? ` Lưu ý: ${label} kỳ này chỉ còn ${formatVND(Math.max(0, cat.remaining))}.`
      : '';
  if (overNote) amounts.push(Math.max(0, cat!.remaining!));
  const each = people > 1 ? ' mỗi người' : '';

  if (source === 'derived' && day <= 0) {
    return {
      reply: `${label} kỳ này đã hết ngân sách nên mình chưa lên kế hoạch gọi món được. Bạn thử tự nấu, hoặc chuyển bớt tiền từ mục còn dư sang ${label} nhé.`,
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
        ? `${label} chỉ còn khoảng ${formatVND(day)} cho ${tomorrow ? 'ngày mai' : 'hôm nay'}${people > 1 ? `, khoảng ${formatVND(per)} mỗi người` : ''}, chưa đủ`
        : `${head}${perNote} ${head || perNote ? 'Mức này' : formatVND(per)} chưa đủ`;
    return {
      reply: `${lead} cho 3 bữa gọi món: 3 bữa rẻ nhất cũng cần khoảng ${formatVND(low)}${each}. Bạn thử tự nấu một hai bữa, hoặc chuyển bớt tiền từ mục còn dư sang ${label} nhé.${overNote}`.replace(/\s+/g, ' ').trim(),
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
      : `${head || perNote ? 'Mức này' : `Mức ${formatVND(per)}${each}`} hơi sát cho 3 bữa gọi món. Kế hoạch tiết kiệm nhất: ${names(plan)}, tổng khoảng ${formatVND(plan.totalMin)} đến ${formatVND(plan.total)}${each} tuỳ quán. Chọn quán giá thấp thì vừa; muốn chắc đủ thì tự nấu một bữa.`;
  return { reply: `${head}${perNote} ${body}${overNote}`.replace(/\s+/g, ' ').trim(), cards, amounts };
}
