import { formatVND, type RecommendationCard } from '@app/shared';
import { parseMoney } from '../lib/money';
import { MEAL_COOK, MEAL_NOT_PLAN, MEAL_PAST, mealPlanShape, mealText, singleMealAsk } from '../lib/mealAsk';
import { normalizeVN } from '../lib/text';
import { COMBO_SUFFIX } from '../services/catalogSearch';
import { comboFamily, MEAL_LABELS, planHomeMeals, planMeals, type HomeMealPlan, type MealPlan, type MealPlanResult, type MealSlot } from '../services/mealPlan';
import { searchCombos } from '../services/catalogSearch';
import { catalogCard, comboCard, withVouchers } from '../services/recommendation';
import { isSpendStatement } from '../services/txChange';
import { budgetSpan, type BudgetSpan } from './budgetSpan';
import type { FinanceContext } from './context';
import { dayFoodBudget } from './recommendReply';

/**
 * "Lên kế hoạch ăn uống một ngày", "thực đơn 3 bữa hôm nay với 150k", "cả ngày nên ăn gì": người dùng muốn ba bữa
 * sáng, trưa, tối vừa ngân sách ngày, không phải danh sách món rời (lỗi UAT 01/12: trợ lý chỉ gợi ý một món).
 * Câu trả lời và thẻ do code soạn (services/mealPlan.ts), không qua LLM. Dùng chung cho router và tool plan_meals.
 */

/** Chưa đặt hạn mức Ăn uống và không nêu số tiền: lên kế hoạch ở mức vừa phải cho một người một ngày. */
export const DEFAULT_DAY_BUDGET = 150_000;

export function isMealPlanAsk(message: string): boolean {
  const shape = mealPlanShape(normalizeVN(message));
  if (!shape.plan) return false;
  // "Ăn uống cả ngày hết 200k" là kể chi, không phải hỏi
  return shape.strong || !isSpendStatement(message);
}

/**
 * Bộ phân loại (LLM) đã xếp là gợi ý ăn uống: chỉ cần câu nhắc kế hoạch / nhiều bữa là đủ để trả kế hoạch ba bữa
 * thay vì danh sách món rời (đường dự phòng khi không có agent).
 */
export function mentionsMealPlan(message: string): boolean {
  const n = mealText(normalizeVN(message));
  return !MEAL_NOT_PLAN.test(n) && !MEAL_PAST.test(n) && !singleMealAsk(n) && /\b(ke hoach|thuc don|lich an|(3|ba) bua|cac bua|ca ngay|sang trua)\b/.test(n);
}

const NUM_WORDS: Record<string, number> = { hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7 };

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
  /** Số ngày cần lên thực đơn, mỗi ngày một khác (agent truyền); không có thì đọc từ câu ("kế hoạch 3 ngày", "cả tuần"). */
  planDays?: number;
  /** Tự nấu từ combo đi chợ (agent truyền khi người dùng đã nói ở lượt trước); không có thì đọc từ câu. */
  cook?: boolean;
}

export interface MealPlanReply {
  reply: string;
  cards: RecommendationCard[];
  /** Mọi số tiền xuất hiện trong câu trả lời (cho number guard). */
  amounts: number[];
  /** Câu hỏi tiếp theo gợi ý (nút bấm). */
  suggestions?: string[];
}

/** Thực đơn nhiều ngày tối đa một tuần; dài hơn thì nhắn lại tuần sau để có thực đơn mới. */
export const MAX_PLAN_DAYS = 7;

const floor1k = (v: number) => Math.floor(v / 1000) * 1000;
const SLOT_WORD: Record<MealSlot, string> = { breakfast: 'sáng', lunch: 'trưa', dinner: 'tối' };
const SLOT_SHORT: Record<MealSlot, string> = { breakfast: 'Sáng', lunch: 'Trưa', dinner: 'Tối' };
const names = (p: MealPlan) => p.meals.map((m) => `${SLOT_WORD[m.slot]} ${m.item.name}`).join(', ');
/**
 * Tên món của combo khi kể theo bữa: "Combo trứng cà chua (2 người)" → "trứng cà chua". Bỏ chữ chỉ bữa trong tên mẫu để
 * không thành "trưa bữa tối tiết kiệm"; còn mỗi tính từ thì gọi là "món …" ("món tiết kiệm", "món nhanh").
 */
export function dishOf(comboName: string): string {
  const t = comboName
    .replace(COMBO_SUFFIX, '')
    .replace(/^combo\s+/iu, '')
    .replace(/(?<![\p{L}])(bữa sáng|bữa trưa|bữa tối|ăn sáng)(?![\p{L}])/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return !t ? 'món tự nấu' : /^(nhanh|tiết kiệm)$/iu.test(t) ? `món ${t}` : t;
}
const homeNames = (p: HomeMealPlan) => p.meals.map((m) => `${SLOT_WORD[m.slot]} ${dishOf(m.combo.name)}`).join(', ');
const slotList = (slots: MealSlot[]) => slots.map((s) => `bữa ${SLOT_WORD[s]}`).join(', ');

/**
 * Số ngày cần lên thực đơn: "kế hoạch 3 ngày", "thực đơn cả tuần", "từ nay tới chủ nhật" → nhiều ngày (tối đa 7);
 * "hôm nay", "ngày mai", "cả ngày" → một ngày. Câu đã bỏ dấu.
 */
export function planDaysOf(n: string, span: BudgetSpan | null): number {
  const explicit = n.match(/\b(\d{1,2}|hai|ba|bon|nam|sau|bay) ngay\b/);
  const v = explicit ? (NUM_WORDS[explicit[1]!] ?? Number(explicit[1])) : 0;
  if (v >= 2) return Math.min(v, MAX_PLAN_DAYS);
  if (/\b(hom nay|ngay mai|mai|1 ngay|mot ngay|ca ngay|moi ngay)\b/.test(n)) return 1;
  if (/\b(1 tuan|mot tuan|tuan toi|tuan sau)\b/.test(n)) return MAX_PLAN_DAYS;
  return span && span.days >= 2 ? Math.min(span.days, MAX_PLAN_DAYS) : 1;
}

export function mealPlanReply(ctx: FinanceContext, text: string, opts: MealPlanOptions = {}): MealPlanReply {
  const n = normalizeVN(text);
  const cat = ctx.categories.find((c) => c.key === 'food');
  const label = cat?.label ?? 'Ăn uống';
  const stated = opts.budget ?? parseMoney(text);
  const people = opts.people ?? peopleOf(n);
  const cook = opts.cook ?? MEAL_COOK.test(mealText(n));
  const tomorrow = /(?<!pho )\b(ngay mai|mai|tuan toi|tuan sau)\b/.test(n);
  const textSpan = budgetSpan(text, ctx.today, ctx.daysLeft);
  const planDays = Math.max(1, Math.min(opts.planDays ?? planDaysOf(n, textSpan), MAX_PLAN_DAYS));

  // Ngân sách ngày: số người dùng nêu (chia theo ngày nếu là tiền cho nhiều ngày); không nêu → phần còn lại của Ăn uống
  // chia đều cho số ngày còn lại của kỳ; chưa đặt hạn mức → mức vừa phải.
  let span: BudgetSpan | null = null;
  let day: number;
  let source: 'stated' | 'derived' | 'default';
  if (stated !== null && stated > 0) {
    span = opts.days && opts.days >= 2 ? { days: Math.min(opts.days, 62), label: `${opts.days} ngày` } : opts.days === 1 ? null : textSpan;
    day = span ? floor1k(stated / span.days) : stated;
    source = 'stated';
  } else if (cat && cat.limit !== null) {
    // Cùng mức "Mỗi ngày còn chi được" trên Tổng quan (phần chi linh hoạt chia ngày, không vượt phần Ăn uống còn lại),
    // không lấy riêng Ăn uống chia ngày nữa: trước đây chỗ này ra 18.000đ trong khi gợi ý một bữa ra 51.000đ (Linh 02/12)
    day = dayFoodBudget(ctx, cat) ?? cat.perDayLeft ?? 0;
    source = 'derived';
  } else {
    day = DEFAULT_DAY_BUDGET;
    source = 'default';
  }
  // Số nêu cho một ngày lớn hơn phần Ăn uống còn lại: lên thực đơn theo phần còn lại và nói rõ (Linh 02/12)
  const foodLeft = cat?.remaining !== null && cat?.remaining !== undefined ? Math.max(0, floor1k(cat.remaining)) : null;
  const cappedDay = source === 'stated' && foodLeft !== null && foodLeft > 0 && day > foodLeft ? day : null;
  if (cappedDay !== null) day = foodLeft!;
  // Gọi món: mỗi người một suất. Tự nấu: cả nhà nấu chung, ngân sách là của cả ngày.
  const per = people > 1 && !cook ? floor1k(day / people) : day;
  const amounts = [day, per, ...(stated ? [stated] : []), ...(span ? [span.days] : []), ...(people > 1 ? [people] : []), ...(planDays > 1 ? [planDays] : [])];
  const when = planDays > 1 ? '' : tomorrow ? 'ngày mai' : 'hôm nay';

  // Mức ngày đúng là phần Ăn uống chia ngày thì gọi "Ăn uống"; là mức chi chung (mọi mục trừ hóa đơn) thì gọi "Mức chi"
  const who = source === 'derived' && cat && day !== (cat.perDayLeft ?? -1) ? 'Mức chi' : label;
  const head =
    source === 'stated'
      ? span
        ? `${formatVND(stated!)} ${span.label} là ${formatVND(day)} mỗi ngày.`
        : ''
      : source === 'derived'
        ? planDays > 1
          ? `${who} còn ${formatVND(day)} mỗi ngày.`
          : `${who} còn ${formatVND(day)} cho ${when}.`
        : `${label} chưa đặt ngân sách nên mình lên ở mức vừa phải.`;
  const perNote = people > 1 && !cook ? ` Chia cho ${people} người là ${formatVND(per)} mỗi người.` : '';
  const overNote =
    cappedDay !== null
      ? ` ${label} tháng này chỉ còn ${formatVND(day)}, nên mình lên thực đơn trong mức đó thay vì ${formatVND(cappedDay)}.`
      : source === 'stated' && cat?.remaining !== null && cat?.remaining !== undefined && stated! > cat.remaining
        ? ` Lưu ý: ${label} tháng này chỉ còn ${formatVND(Math.max(0, cat.remaining))}.`
        : '';
  if (cappedDay !== null) amounts.push(cappedDay, day);
  if (overNote) amounts.push(Math.max(0, cat!.remaining!));
  const each = people > 1 && !cook ? ' mỗi người' : '';
  const tidy = (x: string) => x.replace(/\s+/g, ' ').trim();

  if (source === 'derived' && day <= 0) {
    return {
      reply: cook
        ? `${label} tháng này đã hết ngân sách nên mình chưa lên thực đơn đi chợ được. Bạn chuyển bớt tiền từ mục còn dư sang ${label} nhé.`
        : `${label} tháng này đã hết ngân sách nên mình chưa lên kế hoạch gọi món được. Bạn thử tự nấu, hoặc chuyển bớt tiền từ mục còn dư sang ${label} nhé.`,
      cards: [],
      amounts,
    };
  }
  const shortLead = (what: string) =>
    source === 'derived'
      ? `${who} chỉ còn ${formatVND(day)} ${planDays > 1 ? 'mỗi ngày' : `cho ${when}`}${people > 1 && !cook ? `, ${formatVND(per)} mỗi người` : ''}, chưa đủ cho ${what}`
      : `${head}${perNote} ${head || perNote ? 'Mức này' : formatVND(per)} chưa đủ cho ${what}`;

  if (cook) return homeReply();

  // ───── Gọi món: mỗi ngày ba bữa, nhiều ngày thì mỗi ngày một thực đơn ─────
  const days: MealPlanResult[] = [];
  const used: string[][] = [];
  for (let d = 0; d < planDays; d++) {
    const res = planMeals({ budget: per, text, avoid: opts.avoid, notSpicy: opts.notSpicy, avoidBases: used.flat(), recentBases: used.at(-1) ?? [] });
    days.push(res);
    if (!res.plan) break;
    used.push(res.plan.meals.map((m) => m.item.base));
  }
  const first = days[0]!;
  if (first.fit === 'none' || !first.plan) {
    const low = first.cheapest?.totalMin ?? 0;
    if (low) amounts.push(low);
    // Không đủ: đưa phương án sát nhất TRONG số tiền người dùng có (QC 02/12 vòng 5, Q22), không mặc định bảo đổi ngân sách.
    // Sáng tự làm ở nhà, trưa và tối gọi hai món rẻ nhất của kế hoạch rẻ nhất, nếu hai món đó vừa.
    const two = first.cheapest?.meals.filter((m) => m.slot !== 'breakfast') ?? [];
    const twoMin = two.reduce((t, m) => t + m.min, 0);
    if (two.length === 2 && twoMin <= per) {
      amounts.push(twoMin, ...two.map((m) => m.min), low - per);
      const cards2 = withVouchers(two.map((m) => ({ ...catalogCard(m.item), meal: MEAL_LABELS[m.slot] })), 'food');
      return {
        reply: tidy(
          `${shortLead('3 bữa gọi món')}: 3 bữa rẻ nhất cần ${formatVND(low)}${each}, thiếu ${formatVND(low - per)}. Sát nhất trong ${formatVND(per)}: sáng tự làm ở nhà (bánh mì, trứng, mì gói), trưa ${two[0]!.item.name} và tối ${two[1]!.item.name}, chọn quán rẻ nhất thì hết ${formatVND(twoMin)}${each}.${overNote}`,
        ),
        cards: cards2,
        amounts,
      };
    }
    return {
      reply: tidy(`${shortLead('3 bữa gọi món')}: 3 bữa rẻ nhất cũng cần ${formatVND(low)}${each}. Trong mức này, tự nấu một nồi ăn hai bữa là cách sát nhất.${overNote}`),
      cards: [],
      amounts,
      suggestions: [`Thực đơn tự nấu ${Math.floor(per / 1000)}k`],
    };
  }
  const plans = days.map((r) => r.plan!);
  for (const p of plans) amounts.push(p.total, p.totalMin, ...p.meals.flatMap((m) => [m.price, m.min]));
  const unpinned = [...new Set(days.flatMap((r) => r.unpinned))];
  const pinNote = unpinned.length ? ` Món bạn chọn cho ${slotList(unpinned)} chưa có quán vừa mức này nên mình chọn món khác.` : '';
  const cards = withVouchers(
    plans.flatMap((p, d) => p.meals.map((m) => ({ ...catalogCard(m.item), meal: planDays > 1 ? `Ngày ${d + 1} · ${SLOT_SHORT[m.slot]}` : MEAL_LABELS[m.slot] }))),
    'food',
  );

  if (planDays === 1) {
    const plan = plans[0]!;
    const body =
      first.fit === 'within'
        ? `Kế hoạch 3 bữa ${when}: ${names(plan)}. Tổng tối đa ${formatVND(plan.total)}${each}${source === 'default' ? '' : `, vừa mức ${formatVND(per)}`}.`
        : `${head || perNote ? 'Mức này' : `Mức ${formatVND(per)}${each}`} chỉ đủ 3 bữa gọi món nếu chọn quán giá thấp. Kế hoạch tiết kiệm nhất: ${names(plan)}, tổng từ ${formatVND(plan.totalMin)} đến ${formatVND(plan.total)}${each} tuỳ quán; muốn chắc đủ thì tự nấu một bữa.`;
    return { reply: tidy(`${head}${perNote} ${body}${pinNote}${overNote}`), cards, amounts };
  }

  const sumMax = plans.reduce((s, p) => s + p.total, 0);
  const sumMin = plans.reduce((s, p) => s + p.totalMin, 0);
  amounts.push(sumMax, sumMin);
  const tight = days.filter((r) => r.fit === 'tight').length;
  const lines = plans.map((p, d) => `Ngày ${d + 1}: ${names(p)}.`).join(' ');
  const tail =
    tight === 0
      ? `Tổng tối đa cả ${planDays} ngày ${formatVND(sumMax)}${each}, ngày nào cũng không quá ${formatVND(per)}.`
      : `${tight === planDays ? `Cả ${planDays} ngày` : `Có ${tight} ngày`} chỉ vừa mức ${formatVND(per)}${each} nếu chọn quán giá thấp; cả ${planDays} ngày từ ${formatVND(sumMin)} đến ${formatVND(sumMax)}${each} tuỳ quán.`;
  if (tight > 0 && tight < planDays) amounts.push(tight);
  // Mức ngày thấp thì chỉ một thực đơn vừa: nói thật thay vì "mỗi ngày một thực đơn" rồi lặp lại 7 lần (Linh 02/12)
  const menuKey = (p: MealPlan) => p.meals.map((m) => m.item.id).join('|');
  if (plans.length > 1 && plans.every((p) => menuKey(p) === menuKey(plans[0]!))) {
    const p0 = plans[0]!;
    amounts.push(p0.total, p0.totalMin);
    return {
      reply: tidy(
        `${head}${perNote} Với mức này chỉ có một thực đơn gọi món vừa túi, dùng được cho cả ${planDays} ngày: ${names(p0)}, mỗi ngày từ ${formatVND(p0.totalMin)} đến ${formatVND(p0.total)}${each} tuỳ quán. Muốn đổi món thì tự nấu vài bữa sẽ dư ra nhiều hơn.${pinNote}${overNote}`,
      ),
      cards: cards.slice(0, p0.meals.length),
      amounts,
    };
  }
  return {
    reply: tidy(`${head}${perNote} Kế hoạch ${planDays} ngày ${tomorrow ? 'từ ngày mai' : 'từ hôm nay'}, mỗi ngày một thực đơn: ${lines} ${tail}${pinNote}${overNote}`),
    cards,
    amounts,
  };

  // ───── Tự nấu: ba combo đi chợ mỗi ngày ─────
  function homeReply(): MealPlanReply {
    const plans: HomeMealPlan[] = [];
    let cheapest: number | null = null;
    const usedFamilies: string[][] = [];
    for (let d = 0; d < planDays; d++) {
      const r = planHomeMeals({ budget: day, text, avoid: opts.avoid, avoidFamilies: usedFamilies.flat(), recentFamilies: usedFamilies.at(-1) ?? [] });
      cheapest ??= r.cheapest;
      if (!r.plan) break;
      plans.push(r.plan);
      usedFamilies.push(r.plan.meals.map((m) => comboFamily(m.combo.name)));
    }
    const forWho = people > 1 ? ` cho cả nhà ${people} người` : '';
    if (plans.length === 0) {
      if (cheapest) amounts.push(cheapest);
      // Phương án sát nhất trong số tiền có: một gói đi chợ nấu một lần, chia hai bữa (QC 02/12 vòng 5)
      const [one] = searchCombos(day, text);
      if (one) {
        amounts.push(one.total);
        return {
          reply: tidy(
            `${shortLead('3 bữa tự nấu riêng')}: 3 gói đi chợ rẻ nhất cần ${formatVND(cheapest ?? 0)}. Sát nhất trong ${formatVND(day)}: mua ${one.combo.name} (${formatVND(one.total)}), nấu một lần chia hai bữa trưa và tối; sáng ăn đơn giản ở nhà. Giá đồ đi chợ là giá mẫu tham khảo.${overNote}`,
          ),
          cards: withVouchers([{ ...comboCard(one.combo, one.parts) }], 'food'),
          amounts,
        };
      }
      return {
        reply: tidy(`${shortLead('3 bữa tự nấu')}: 3 gói đi chợ rẻ nhất cũng cần ${formatVND(cheapest ?? 0)}, và chưa gói nào dưới ${formatVND(day)}. Mức này chỉ đủ đồ ăn nhanh ở nhà như mì gói, trứng.${overNote}`),
        cards: [],
        amounts,
      };
    }
    for (const p of plans) amounts.push(p.total, ...p.meals.map((m) => m.total));
    // Combo là thẻ to (danh sách đồ đi chợ): nhiều ngày thì chỉ đưa thẻ của ngày đầu
    const cards = withVouchers(
      plans[0]!.meals.map((m) => ({ ...comboCard(m.combo, m.parts), meal: planDays > 1 ? `Ngày 1 · ${SLOT_SHORT[m.slot]}` : MEAL_LABELS[m.slot] })),
      'food',
    );
    const note = 'Giá đồ đi chợ là giá mẫu tham khảo.';
    if (planDays === 1) {
      const p = plans[0]!;
      return {
        reply: tidy(`${head} Thực đơn tự nấu ${when}: ${homeNames(p)}. Đi chợ hết ${formatVND(p.total)}${forWho}${source === 'default' ? '' : `, vừa mức ${formatVND(day)}`}. ${note}${overNote}`),
        cards,
        amounts,
      };
    }
    const sum = plans.reduce((s, p) => s + p.total, 0);
    amounts.push(sum);
    const lines = plans.map((p, d) => `Ngày ${d + 1}: ${homeNames(p)}.`).join(' ');
    return {
      reply: tidy(`${head} Thực đơn tự nấu ${planDays} ngày ${tomorrow ? 'từ ngày mai' : 'từ hôm nay'}: ${lines} Cả ${planDays} ngày đi chợ hết ${formatVND(sum)}${forWho}, ngày nào cũng không quá ${formatVND(day)}. Thẻ bên dưới là đồ đi chợ của ngày 1. ${note}${overNote}`),
      cards,
      amounts,
    };
  }
}
