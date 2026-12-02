import { formatVND, isFixedCost, type RecommendationCard } from '@app/shared';
import { normalizeVN } from '../lib/text';
import { recommend } from '../services/recommendation';
import type { FinanceContext } from './context';

/**
 * Trợ lý mua sắm: lên kế hoạch chi trước, rồi mới đưa món (QC 02/12: trước đây "Với 500k cho Mua sắm, đây là vài món
 * đáng cân nhắc" rồi liệt kê ngay, không nói món đó để lại bao nhiêu cho cả tháng).
 * Kế hoạch tính bằng code từ ngân sách của mục chi: còn bao nhiêu cho mấy ngày, mua tới mức người dùng nêu thì còn lại
 * bao nhiêu, vượt thì vượt bao nhiêu và bù từ mục nào (hoặc đợi tháng mới). Mức tìm món theo kế hoạch: không vượt phần
 * còn lại của mục; người dùng không nêu giá thì lấy đúng phần còn lại.
 */

type Category = FinanceContext['categories'][number];

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const floor1k = (v: number) => Math.floor(v / 1000) * 1000;

export interface ShoppingPlan {
  /** Câu kế hoạch, đứng trước danh sách món. */
  lead: string;
  /** Mức giá tìm món theo kế hoạch; null = theo giá người dùng nêu (hoặc không giới hạn). */
  cap: number | null;
  /** Món có giá tới `cap` vẫn làm mục chi vượt (mục đã hết ngân sách). */
  over: boolean;
  amounts: number[];
}

/**
 * Phần một mục chi bớt được mà vẫn đủ cho các ngày còn lại theo nhịp chi từ đầu tháng của chính mục đó (không rút cạn
 * Ăn uống để mua một món đồ).
 */
function spare(ctx: FinanceContext, c: Category): number {
  const elapsed = Math.max(1, ctx.periodDays - ctx.daysLeft + 1);
  const keep = Math.ceil(((c.spent / elapsed) * ctx.daysLeft) / 1000) * 1000;
  return Math.max(0, floor1k((c.remaining ?? 0) - keep));
}

/**
 * Mục bù phần vượt, cùng thứ tự với gợi ý bù của Ví (`suggestReallocation`): mục dự phòng trước, không lấy mục ưu tiên
 * cao khi còn nguồn khác, rồi mục còn dư nhiều nhất. Chỉ nhận mục bớt được ít nhất `need` (xem `spare`).
 */
function donorFor(ctx: FinanceContext, key: string, need = 0): Category | null {
  const room = ctx.categories.filter((c) => c.key !== key && !isFixedCost(c.key) && c.remaining !== null && spare(ctx, c) > 0 && spare(ctx, c) >= need);
  const preferred = room.filter((c) => c.priority < 3);
  return (preferred.length > 0 ? preferred : room).sort((a, b) => a.priority - b.priority || b.remaining! - a.remaining!)[0] ?? null;
}

/** Cách bù `need`: chuyển từ mục còn dư đủ, hoặc đợi tháng mới. */
function coverText(ctx: FinanceContext, cat: Category, need: number, amounts: number[]): string {
  const d = donorFor(ctx, cat.key, need);
  if (d) {
    amounts.push(d.remaining!);
    return `chuyển ${formatVND(need)} từ ${d.label} (còn ${formatVND(d.remaining!)}) sang, nhắn "chuyển ${formatVND(need)} từ ${d.label.toLowerCase()} sang ${cat.label.toLowerCase()}"`;
  }
  return `đợi tháng mới từ ${ddmm(nextDay(ctx.periodEnd))}`;
}

export function shoppingPlan(ctx: FinanceContext, cat: Category | undefined, price: number | null): ShoppingPlan | null {
  if (!cat || cat.limit === null || cat.remaining === null) return null;
  const left = floor1k(cat.remaining);
  const days = ctx.daysLeft;
  const amounts = [cat.limit, cat.spent, Math.abs(left), days];
  const status =
    left > 0
      ? `${cat.label} còn ${formatVND(left)} cho ${days} ngày còn lại của tháng (ngân sách ${formatVND(cat.limit)}).`
      : `${cat.label} tháng này đã hết ngân sách (đã chi ${formatVND(cat.spent)} trên ${formatVND(cat.limit)}).`;

  if (left <= 0) {
    if (price === null) {
      const d = donorFor(ctx, cat.key);
      if (d) amounts.push(d.remaining!);
      const move = d ? `, hoặc chuyển tiền từ ${d.label} (còn ${formatVND(d.remaining!)}) sang trước khi mua` : '';
      return { lead: `${status} Mua thêm món nào cũng là vượt, nên đợi tháng mới từ ${ddmm(nextDay(ctx.periodEnd))}${move}.`, cap: 0, over: true, amounts };
    }
    amounts.push(price);
    return { lead: `${status} Món ${formatVND(price)} sẽ làm mục này vượt thêm ${formatVND(price)}; nếu cần mua thì ${coverText(ctx, cat, price, amounts)}.`, cap: null, over: true, amounts };
  }
  if (price === null) {
    return { lead: `${status} Món dưới ${formatVND(left)} thì tháng này không vượt; mua món nào thì phần còn lại cho ${days} ngày là ${formatVND(left)} trừ giá món đó.`, cap: left, over: false, amounts };
  }
  amounts.push(price);
  if (price <= left) {
    amounts.push(left - price);
    return { lead: `${status} Mua món tới ${formatVND(price)} thì ${cat.label} còn ${formatVND(left - price)} cho ${days} ngày còn lại.`, cap: price, over: false, amounts };
  }
  const need = price - left;
  amounts.push(need);
  return {
    lead: `${status} Món ${formatVND(price)} sẽ làm ${cat.label} vượt ${formatVND(need)}. Hai cách: chọn món dưới ${formatVND(left)}, hoặc ${coverText(ctx, cat, need, amounts)}.`,
    cap: left,
    over: false,
    amounts,
  };
}

/** Tìm món tới một mức giá; `exact` = mọi món đều không quá mức (false: không có món nào, đưa món gần nhất phía trên). */
export type FindProducts = (budget: number) => { cards: RecommendationCard[]; exact: boolean };

/** Câu xin gợi ý mua sắm không nêu món cụ thể: bỏ từ đệm, số tiền và chữ chỉ mục chi thì không còn gì. */
const GENERIC = (text: string) =>
  normalizeVN(text)
    .replace(/\d+(?:[.,]\d+)?\s*(k|tr|trieu|nghin|ngan|d|dong|vnd)?\b/g, ' ')
    .replace(/\b(goi y|de xuat|do|mua sam|sam|mua|mon|san pham|hang|gi|nao|cho|minh|toi|em|ban|duoi|tren|tam|khoang|voi|muon|can|tim|nen|re|di|nhe|a|oi|thang nay|hom nay|vai|mot it|it)\b/g, ' ')
    .replace(/[^a-z]+/g, ' ')
    .trim() === '';

/** Tìm bằng bộ gợi ý (find_recommendations, đường nhanh). */
export const recommendProducts =
  (text: string): FindProducts =>
  (budget) => {
    // Câu chung chung ("gợi ý đồ mua sắm") không có từ nào chỉ món: tìm theo giá thay vì theo chữ (trước đây không khớp món nào)
    const r = recommend({ intentType: 'product', budget, text: GENERIC(text) ? '' : text });
    return { cards: r.cards, exact: r.cards.length > 0 && !r.message };
  };

/**
 * Câu trả lời mua sắm: kế hoạch trước, rồi món theo mức của kế hoạch. Không có món nào vừa phần còn lại mà người dùng
 * đã nêu giá cao hơn: đưa món tới giá đó và nói rõ là sẽ vượt. `what` là tên thứ đang tìm ("tai nghe") cho câu dẫn.
 */
export function shoppingReply(
  ctx: FinanceContext,
  cat: Category | undefined,
  price: number | null,
  find: FindProducts,
  what?: string,
): { reply: string; cards: RecommendationCard[]; budget: number; amounts: number[] } | null {
  const plan = shoppingPlan(ctx, cat, price);
  if (!plan) return null;
  if (plan.cap === 0) return { reply: plan.lead, cards: [], budget: 0, amounts: plan.amounts };
  const budget = plan.cap ?? price!;
  const thing = what ? `lựa chọn ${what}` : 'món';
  let r = find(budget);
  let tail: string;
  if (r.cards.length > 0 && r.exact) {
    tail = `Đây là vài ${thing} dưới ${formatVND(budget)}:`;
  } else if (price !== null && budget < price) {
    r = find(price);
    if (!r.exact) r = { ...r, cards: [] };
    tail =
      r.cards.length > 0
        ? `Chưa có ${thing} nào dưới ${formatVND(budget)} trong danh sách món mẫu; các món dưới đây (tới ${formatVND(price)}) sẽ làm ${cat!.label} vượt.`
        : `Chưa có ${thing} nào dưới ${formatVND(price)} trong danh sách món mẫu. Bạn thử đổi từ khoá nhé!`;
  } else {
    tail = `Chưa có ${thing} nào dưới ${formatVND(budget)} trong danh sách món mẫu.${r.cards.length > 0 ? ' Các món gần nhất bên dưới có giá cao hơn mức này.' : ' Bạn thử đổi từ khoá nhé!'}`;
  }
  return { reply: `${plan.lead} ${tail}`, cards: r.cards, budget, amounts: [...plan.amounts, budget] };
}
