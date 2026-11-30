import { formatVND, type PlatformKey, type RecommendationCard } from '@app/shared';
import dataset from '../data/recommendations.json' with { type: 'json' };
import { normalizeVN } from '../lib/text';
import { todayVN } from '../lib/time';
import { bestVoucherFor } from './vouchers';

export type RecIntentType = 'food' | 'product' | 'grocery';

interface ItemBase {
  id: string;
  name: string;
  thumbnail_url: string;
  platform: string;
  platform_key: string;
  keywords: string[];
  tag: string | null;
}
interface PricedItem extends ItemBase {
  type: 'food' | 'product' | 'grocery';
  price_min: number;
  price_max: number;
  price_display: string;
  deeplink: string;
  rating: number | null;
}
interface ComboTemplate extends ItemBase {
  type: 'combo';
  items: { product_id: string; price: number }[];
}
type Item = PricedItem | ComboTemplate;

const ITEMS = (dataset as { items: Item[] }).items;
const PRICED = ITEMS.filter((i): i is PricedItem => i.type !== 'combo');
const COMBOS = ITEMS.filter((i): i is ComboTemplate => i.type === 'combo');

export const MIN_BUDGET = 30_000;
export const MAX_CARDS = 5;

export interface RecQuery {
  intentType: RecIntentType;
  budget: number;
  /** Câu gốc của người dùng, để ưu tiên món khớp từ khóa ("phở", "bún"…). */
  text?: string;
}

export interface RecResult {
  cards: RecommendationCard[];
  /** Thông báo khi không gợi ý được (ngân sách thấp / không có kết quả). */
  message: string | null;
}

function toCard(i: PricedItem): RecommendationCard {
  return {
    id: i.id,
    type: i.type === 'food' ? 'food' : 'product',
    name: i.name,
    thumbnail_url: i.thumbnail_url,
    price_display: i.price_display,
    price_max: i.price_max,
    platform: i.platform,
    platform_key: i.platform_key as PlatformKey,
    deeplink: i.deeplink,
    rating: i.rating,
    tag: i.tag,
  };
}

function comboCard(c: ComboTemplate): RecommendationCard | null {
  const parts = c.items.map((it) => ({ it, p: PRICED.find((p) => p.id === it.product_id) }));
  if (parts.some((x) => !x.p)) return null;
  const total = c.items.reduce((s, it) => s + it.price, 0);
  return {
    id: c.id,
    type: 'combo',
    name: c.name,
    thumbnail_url: c.thumbnail_url,
    price_display: `~${formatVND(total)}`,
    price_max: total,
    platform: c.platform,
    platform_key: c.platform_key as PlatformKey,
    deeplink: parts[0]!.p!.deeplink,
    rating: null,
    tag: c.tag,
    combo_items: parts.map(({ it, p }) => ({ name: p!.name, price: it.price, deeplink: p!.deeplink })),
  };
}

function keywordScore(item: ItemBase, text?: string): number {
  if (!text) return 0;
  const t = normalizeVN(text);
  return item.keywords.some((k) => t.includes(k)) ? 1 : 0;
}

/** US-04 rule 2–8: lọc price_max ≤ budget, xếp theo độ khớp từ khóa → độ khớp giá → rating; tối đa 5. */
export function recommend(q: RecQuery): RecResult {
  if (q.budget < MIN_BUDGET) {
    return {
      cards: [],
      message: `Ngân sách ${formatVND(q.budget)} chưa đủ để gợi ý. Thử với 30k trở lên, hoặc áp dụng tái phân bổ nhé!`,
    };
  }

  if (q.intentType === 'grocery') {
    const combos = COMBOS.map(comboCard)
      .filter((c): c is RecommendationCard => c !== null && c.price_max <= q.budget)
      .sort((a, b) => keywordScoreById(b.id, q.text) - keywordScoreById(a.id, q.text) || b.price_max - a.price_max);
    if (combos.length > 0) return { cards: withVouchers([combos[0]!], 'food'), message: null };
  }

  const wanted = q.intentType === 'food' ? ['food'] : q.intentType === 'grocery' ? ['grocery'] : ['product'];
  const cards = PRICED.filter((i) => wanted.includes(i.type) && i.price_max <= q.budget)
    .sort(
      (a, b) =>
        keywordScore(b, q.text) - keywordScore(a, q.text) ||
        (q.budget - a.price_max) - (q.budget - b.price_max) ||
        (b.rating ?? 0) - (a.rating ?? 0),
    )
    .slice(0, MAX_CARDS)
    .map(toCard);

  if (cards.length === 0) {
    return {
      cards: [],
      message: `Chưa tìm được gợi ý dưới ${formatVND(q.budget)}. Thử tăng ngân sách một chút hoặc đổi sang món khác nhé!`,
    };
  }
  return { cards: withVouchers(cards, q.intentType === 'product' ? 'shopping' : 'food'), message: null };
}

/** Gắn ưu đãi MoMo tốt nhất (theo nền tảng và giá tối đa của món) vào từng thẻ; không có thì bỏ trống. */
function withVouchers(cards: RecommendationCard[], category: 'food' | 'shopping'): RecommendationCard[] {
  const today = todayVN();
  return cards.map((c) => {
    const voucher = bestVoucherFor(category, c.platform_key, c.price_max, today);
    return voucher ? { ...c, voucher } : c;
  });
}

function keywordScoreById(id: string, text?: string): number {
  const item = ITEMS.find((i) => i.id === id);
  return item ? keywordScore(item, text) : 0;
}
