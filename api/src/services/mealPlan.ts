import { normalizeVN } from '../lib/text';
import { ITEMS, type CatalogItem } from './catalogSearch';

/**
 * Kế hoạch ăn uống một ngày: ba bữa sáng, trưa, tối lấy từ catalog mẫu. Hàm thuần, tất định, mọi số do code tính
 * (model không tự cộng giá).
 *
 * Giá mỗi món trong catalog là một khoảng (price.min–price.max, thẻ ghi "25k–40k/phần"). Ba mức kết quả:
 * - within: tổng giá tối đa ≤ ngân sách ngày, chắc chắn vừa. Ngân sách chia theo tỉ trọng từng bữa (sáng nhẹ, trưa và
 *   tối là bữa chính); chọn tổ hợp có giá từng bữa gần mức của bữa đó, đánh giá cao, trưa và tối khác loại;
 * - tight: chưa có tổ hợp nào chắc vừa, nhưng chọn quán giá thấp thì vừa (tổng giá thấp ≤ ngân sách): đưa phương án có
 *   tổng tối đa nhỏ nhất trong số đó, câu trả lời nói rõ tổng là một khoảng;
 * - none: giá thấp nhất của ba bữa rẻ nhất vẫn vượt ngân sách: không đưa món, chỉ nói rẻ nhất cần bao nhiêu.
 *
 * Mỗi bữa có một nhóm món hợp bữa đó (bánh mì, cháo, phở buổi sáng; cơm, bún, mì buổi trưa…); mỗi món gốc lấy vài biến
 * thể đại diện rồi duyệt mọi tổ hợp ba bữa không trùng món gốc (vài nghìn tổ hợp, vài ms).
 */

export type MealSlot = 'breakfast' | 'lunch' | 'dinner';
export const MEAL_SLOTS: readonly MealSlot[] = ['breakfast', 'lunch', 'dinner'];
export const MEAL_LABELS: Record<MealSlot, string> = { breakfast: 'Bữa sáng', lunch: 'Bữa trưa', dinner: 'Bữa tối' };

/** Tỉ trọng ngân sách ngày của từng bữa. */
const SHARE: Record<MealSlot, number> = { breakfast: 0.25, lunch: 0.4, dinner: 0.35 };

/** Món gốc hợp từng bữa (theo `base` của catalog). Đồ uống, ăn vặt, lẩu, pizza không tính là một bữa của một người. */
const POOLS: Record<MealSlot, ReadonlySet<string>> = {
  breakfast: new Set(['banh_mi', 'banh_cuon', 'chao_ga', 'pho_bo', 'hu_tieu', 'bun_bo_hue', 'mi_quang']),
  lunch: new Set(['com_tam', 'com_ga', 'com_rang', 'bun_cha', 'bun_bo_hue', 'mi_quang', 'mi_xao', 'hu_tieu', 'pho_bo']),
  dinner: new Set(['com_tam', 'com_ga', 'com_rang', 'bun_cha', 'mi_xao', 'banh_xeo', 'burger', 'ga_ran', 'sushi', 'bit_tet']),
};

export interface MealPick {
  slot: MealSlot;
  item: CatalogItem;
  /** Giá tối đa của món (price.max). */
  price: number;
  /** Giá thấp nhất của món (price.min). */
  min: number;
}

export interface MealPlan {
  meals: MealPick[];
  /** Tổng giá tối đa. */
  total: number;
  /** Tổng giá thấp nhất. */
  totalMin: number;
}

export type MealPlanFit = 'within' | 'tight' | 'none';

export interface MealPlanQuery {
  /** Ngân sách cho cả ngày của một người (VND). */
  budget: number;
  /** Câu của người dùng: đọc "không cay" và món nhắc tới để ưu tiên. */
  text?: string;
  /** Không ăn cay (người dùng nói ở lượt trước); câu hiện tại có "không cay" thì cũng tính. */
  notSpicy?: boolean;
  /** Món vừa gợi ý mà người dùng muốn đổi ("đổi món khác"): tên món, bỏ qua món gốc tương ứng nếu còn phương án khác. */
  avoid?: string[];
}

export interface MealPlanResult {
  fit: MealPlanFit;
  /** null khi fit = none. */
  plan: MealPlan | null;
  /** Ba bữa rẻ nhất (tổng giá thấp nhỏ nhất): để nói "rẻ nhất cũng cần khoảng X" khi không đủ. */
  cheapest: MealPlan | null;
}

interface Candidate {
  item: CatalogItem;
  price: number;
  min: number;
  base: string;
  category: string;
  /** Điểm riêng của món ở bữa này (càng thấp càng tốt), chưa tính tổ hợp. */
  cost: number;
}

const NOT_SPICY = /\b(khong (an )?cay|ko cay|k cay|it cay|so cay)\b/;

function eligible(i: CatalogItem, notSpicy: boolean): boolean {
  if (i.type !== 'food' || !i.availability.in_stock) return false;
  if (i.attributes.portion !== undefined && i.attributes.portion !== 1) return false;
  if (notSpicy && i.attributes.spicy === true) return false;
  return true;
}

/** Điểm của một món ở một bữa: lệch khỏi mức của bữa (vượt mức phạt nặng hơn), đánh giá cao và món người dùng thích được cộng. */
function slotCost(price: number, target: number, rating: number | null, liked: boolean): number {
  const dev = (price - target) / target;
  return (dev > 0 ? 2 * dev * dev : dev * dev) - 0.1 * ((rating ?? 4) - 4) - (liked ? 0.3 : 0);
}

/** Món người dùng nhắc trong câu ("thích ăn bún chả", "sáng ăn phở") → món gốc được ưu tiên. Câu đã bỏ dấu. */
const LIKES: [RegExp, string[]][] = [
  [/\bbanh mi\b/, ['banh_mi']],
  [/\bbanh cuon\b/, ['banh_cuon']],
  [/\bchao\b/, ['chao_ga']],
  [/\bpho\b(?! mai)/, ['pho_bo']],
  [/\bhu tieu\b/, ['hu_tieu']],
  [/\bbun bo\b/, ['bun_bo_hue']],
  [/\bbun cha\b/, ['bun_cha']],
  [/\bbun\b(?! (bo|cha))/, ['bun_cha', 'bun_bo_hue']],
  [/\bmi quang\b/, ['mi_quang']],
  [/\bmi xao\b/, ['mi_xao']],
  [/\bcom tam\b/, ['com_tam']],
  [/\bcom ga\b/, ['com_ga']],
  [/\bcom (rang|chien)\b/, ['com_rang']],
  [/\bcom\b(?! (tam|ga|rang|chien|nuoc))/, ['com_tam', 'com_ga', 'com_rang']],
  [/\bbanh xeo\b/, ['banh_xeo']],
  [/\b(ham)?burger\b/, ['burger']],
  [/\bga ran\b/, ['ga_ran']],
  [/\bsushi\b/, ['sushi']],
  [/\b(bit tet|steak)\b/, ['bit_tet']],
];

function likedBases(text: string): Set<string> {
  return new Set(LIKES.filter(([re]) => re.test(text)).flatMap(([, bases]) => bases));
}

const byId = (a: Candidate, b: Candidate) => (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0);
const rating = (c: Candidate) => c.item.rating.average ?? 0;

/** Ứng viên của một bữa: mỗi món gốc tối đa 4 biến thể (gần mức của bữa nhất, rẻ nhất theo giá tối đa và theo giá thấp, đánh giá cao nhất trong mức). */
function candidates(slot: MealSlot, target: number, notSpicy: boolean, liked: Set<string>, avoid: Set<string>): Candidate[] {
  const byBase = new Map<string, Candidate[]>();
  for (const i of ITEMS) {
    if (!POOLS[slot].has(i.base) || avoid.has(i.base) || !eligible(i, notSpicy)) continue;
    const c: Candidate = { item: i, price: i.price.max, min: i.price.min, base: i.base, category: i.category.key, cost: slotCost(i.price.max, target, i.rating.average, liked.has(i.base)) };
    const list = byBase.get(i.base);
    if (list) list.push(c);
    else byBase.set(i.base, [c]);
  }
  const out: Candidate[] = [];
  for (const list of byBase.values()) {
    const picks = new Map<string, Candidate>();
    const add = (c: Candidate | undefined) => {
      if (c) picks.set(c.item.id, c);
    };
    add([...list].sort((a, b) => a.cost - b.cost || byId(a, b))[0]);
    add([...list].sort((a, b) => a.price - b.price || rating(b) - rating(a) || byId(a, b))[0]);
    add([...list].sort((a, b) => a.min - b.min || a.price - b.price || byId(a, b))[0]);
    add([...list].filter((c) => c.price <= target).sort((a, b) => rating(b) - rating(a) || a.cost - b.cost || byId(a, b))[0]);
    out.push(...picks.values());
  }
  return out.sort((a, b) => a.cost - b.cost || byId(a, b));
}

type Picks = [Candidate, Candidate, Candidate];
interface Scored {
  picks: Picks;
  total: number;
  totalMin: number;
  score: number;
}

const idsOf = (s: Scored) => s.picks.map((p) => p.item.id).join();

/** Duyệt tổ hợp ba bữa không trùng món gốc; `fits` lọc theo (tổng tối đa, tổng giá thấp); tốt nhất trước. */
function combine(cs: Record<MealSlot, Candidate[]>, fits: (total: number, totalMin: number) => boolean, scoreOf: (p: Picks, total: number) => number): Scored[] {
  const out: Scored[] = [];
  for (const b of cs.breakfast) {
    for (const l of cs.lunch) {
      if (l.base === b.base) continue;
      for (const d of cs.dinner) {
        if (d.base === b.base || d.base === l.base) continue;
        const total = b.price + l.price + d.price;
        const totalMin = b.min + l.min + d.min;
        if (!fits(total, totalMin)) continue;
        const picks: Picks = [b, l, d];
        out.push({ picks, total, totalMin, score: scoreOf(picks, total) });
      }
    }
  }
  return out.sort((x, y) => x.score - y.score || x.total - y.total || idsOf(x).localeCompare(idsOf(y)));
}

const toPlan = (s: Scored): MealPlan => ({
  meals: s.picks.map((c, k) => ({ slot: MEAL_SLOTS[k]!, item: c.item, price: c.price, min: c.min })),
  total: s.total,
  totalMin: s.totalMin,
});

/** Người dùng nhắc món ("sáng ăn phở"): chỉ giữ phương án có món đó, nếu có phương án như vậy. */
function preferLiked(list: Scored[], liked: Set<string>): Scored[] {
  if (liked.size === 0) return list;
  const hit = list.filter((s) => s.picks.some((p) => liked.has(p.base)));
  return hit.length ? hit : list;
}

const poolsFor = (target: (s: MealSlot) => number, notSpicy: boolean, liked: Set<string>, avoid: Set<string>) =>
  Object.fromEntries(MEAL_SLOTS.map((s) => [s, candidates(s, target(s), notSpicy, liked, avoid)])) as Record<MealSlot, Candidate[]>;

export function planMeals(q: MealPlanQuery): MealPlanResult {
  const avoid = likedBases(normalizeVN((q.avoid ?? []).join(' ; ')));
  const res = planWith(q, avoid);
  // Bỏ món cũ mà không còn phương án nào thì giữ món cũ còn hơn không có kế hoạch
  return res.fit === 'none' && avoid.size > 0 ? planWith(q, new Set()) : res;
}

function planWith(q: MealPlanQuery, avoid: Set<string>): MealPlanResult {
  const text = normalizeVN(q.text ?? '');
  const notSpicy = q.notSpicy === true || NOT_SPICY.test(text);
  const liked = likedBases(text);
  for (const b of avoid) liked.delete(b);
  const budget = Math.max(0, Math.floor(q.budget));

  // Ba bữa rẻ nhất theo giá thấp: mốc "rẻ nhất cũng cần khoảng X".
  const cheapPools = poolsFor(() => 1, notSpicy, new Set(), avoid);
  const lowest = combine(cheapPools, () => true, (p) => p.reduce((sum, c) => sum + c.min, 0))[0];
  const cheapest = lowest ? toPlan(lowest) : null;
  if (!lowest || budget < lowest.totalMin) return { fit: 'none', plan: null, cheapest };

  const pools = poolsFor((s) => Math.max(1, budget * SHARE[s]), notSpicy, liked, avoid);
  const within = combine(
    pools,
    (total) => total <= budget,
    (p, total) => p.reduce((sum, c) => sum + c.cost, 0) + (p[1].category === p[2].category ? 0.15 : 0) + 0.2 * ((budget - total) / budget) ** 2,
  );
  const best = preferLiked(within, liked)[0];
  if (best) return { fit: 'within', plan: toPlan(best), cheapest };

  // Sát ngân sách: chọn quán giá thấp thì vừa; lấy phương án có tổng tối đa nhỏ nhất (đánh giá cao hơn khi bằng nhau).
  const tight = combine(
    cheapPools,
    (_total, totalMin) => totalMin <= budget,
    (p, total) => total - 1000 * p.reduce((sum, c) => sum + rating(c), 0),
  );
  return { fit: 'tight', plan: toPlan(preferLiked(tight, liked)[0] ?? lowest), cheapest };
}
