import { formatVND, type PlatformKey, type RecommendationCard } from '@app/shared';
import { normalizeVN } from '../lib/text';
import { todayVN } from '../lib/time';
import { searchCatalog, searchCombos, type CatalogCombo, type CatalogItem } from './catalogSearch';
import { bestVoucherFor } from './vouchers';

export type RecIntentType = 'food' | 'product' | 'grocery';

export const MIN_BUDGET = 30_000;
export const MAX_CARDS = 5;

export interface RecQuery {
  intentType: RecIntentType;
  budget: number;
  /** Câu gốc của người dùng, để ưu tiên món khớp từ khóa ("phở", "bún"…). */
  text?: string;
  /** Mức tối thiểu để còn gợi ý (mặc định MIN_BUDGET); thấp hơn khi ngân sách đã chia theo ngày. */
  minBudget?: number;
}

export interface RecResult {
  cards: RecommendationCard[];
  /** Thông báo khi không gợi ý được (ngân sách thấp / không có kết quả). */
  message: string | null;
}

/** Thẻ gợi ý từ một mục catalog (dữ liệu mẫu, web ghi "Ví dụ minh hoạ"). */
export function catalogCard(i: CatalogItem): RecommendationCard {
  return {
    id: i.id,
    type: i.type === 'food' ? 'food' : 'product',
    name: i.name,
    thumbnail_url: i.media.thumbnail_url,
    price_display: i.price.display,
    price_max: i.price.max,
    platform: i.platform.name,
    platform_key: i.platform.key as PlatformKey,
    deeplink: i.deeplink,
    rating: i.rating.average,
    tag: i.tags[0] ?? null,
  };
}

/** Thẻ combo đi chợ: từng món có link riêng, tổng là giá mẫu cố định của combo. */
export function comboCard(combo: CatalogCombo, parts: CatalogItem[]): RecommendationCard {
  const total = combo.items.reduce((s, x) => s + x.price, 0);
  return {
    id: combo.id,
    type: 'combo',
    name: combo.name,
    thumbnail_url: combo.media.thumbnail_url,
    price_display: `~${formatVND(total)}`,
    price_max: total,
    platform: combo.platform.name,
    platform_key: combo.platform.key as PlatformKey,
    deeplink: parts[0]!.deeplink,
    rating: null,
    tag: combo.tags[0] ?? null,
    combo_items: parts.map((p, i) => ({ name: p.name, price: combo.items[i]!.price, deeplink: p.deeplink })),
  };
}

/**
 * US-04 rule 2–8 trên catalog ~5.000 mục: lọc price_max ≤ budget và còn hàng, xếp theo độ khớp từ khoá (BM25) →
 * tận dụng ngân sách → rating, mỗi món gốc chỉ lấy một biến thể, tối đa 5. Tất định và nhanh (chỉ mục dựng sẵn).
 */
/**
 * Bỏ chữ của câu hỏi không phải tên món ("thực đơn", "kế hoạch", "tối nay", "cho 1 người", "tự nấu") trước khi tìm: chữ
 * có dấu của chúng vẫn vào chỉ mục và kéo kết quả về vài món đắt có chữ trùng (QC 02/12 vòng 5: "thực đơn tối nay 60k"
 * ra "chưa có món nào dưới 60.000đ" trong khi "ăn tối 60k" có 5 món).
 */
const NOT_DISH = /(?<![\p{L}])(thực đơn|kế hoạch|lên plan|lập plan|plan|lên|lập|danh sách|gợi ý|tối nay|trưa nay|sáng nay|chiều nay|hôm nay|ngày mai|bữa (?:sáng|trưa|tối|chiều|xế)|tự nấu|nấu ở nhà|cho \d+ người|một người|1 người|sao lại|mấy món này|món này|giúp mình|cho mình)(?![\p{L}])/giu;
export function dishQuery(text: string): string {
  return text.replace(NOT_DISH, ' ').replace(/\s+/g, ' ').trim();
}

export function recommend(q: RecQuery): RecResult {
  if (q.budget < (q.minBudget ?? MIN_BUDGET)) {
    return {
      cards: [],
      message: `Ngân sách ${formatVND(q.budget)} chưa đủ để gợi ý. Thử với 30.000đ trở lên, hoặc chuyển bớt tiền từ mục còn dư nhé!`,
    };
  }

  if (q.intentType === 'grocery') {
    const [best] = searchCombos(q.budget, q.text);
    if (best) return { cards: withVouchers([comboCard(best.combo, best.parts)], 'food'), message: null };
  }

  const res = searchCatalog({
    q: dishQuery(q.text ?? ''),
    types: [q.intentType],
    maxPrice: q.budget,
    inStockOnly: true,
    sort: 'budget_fit',
    diverse: true,
    singlePortion: !/\b(2|hai|ba|3|4) nguoi\b|nhom|ban be|gia dinh|ca nha/.test(normalizeVN(q.text ?? '')),
    pageSize: MAX_CARDS,
  });
  const cards = res.hits.map((h) => catalogCard(h.item));

  if (cards.length === 0) {
    // Không có món nào trong mức: đưa vài món gần nhất phía trên, nói rõ là vượt mức (QC 01/12, AG-028), thay vì trả cụt
    const up = Math.ceil((q.budget + Math.max(10_000, q.budget * 0.5)) / 1000) * 1000;
    const opts = { types: [q.intentType], maxPrice: up, inStockOnly: true, sort: 'budget_fit' as const, diverse: true, pageSize: 3 };
    let near = searchCatalog({ ...opts, q: dishQuery(q.text ?? '') });
    if (near.hits.length === 0 && q.text) near = searchCatalog({ ...opts, q: '' });
    // Chia theo ngày (minBudget) là mức trần cho từng ngày: không đưa món vượt mức
    if (near.hits.length > 0 && q.minBudget === undefined) {
      return {
        cards: withVouchers(near.hits.map((h) => catalogCard(h.item)), q.intentType === 'product' ? 'shopping' : 'food'),
        message: `Chưa có món nào dưới ${formatVND(q.budget)}. Dưới ${formatVND(up)}, cao hơn mức bạn nói ${formatVND(up - q.budget)}, có ${near.hits.length} món bên dưới.`,
      };
    }
    return {
      cards: [],
      message:
        near.hits.length > 0
          ? `Chưa có món nào dưới ${formatVND(q.budget)}. Bạn thử nâng mức lên ${formatVND(up)} hoặc đổi sang món khác nhé!`
          : `Chưa có món nào dưới ${formatVND(up)}. Bạn thử nâng mức lên trên ${formatVND(up)} hoặc đổi sang món khác nhé!`,
    };
  }
  return { cards: withVouchers(cards, q.intentType === 'product' ? 'shopping' : 'food'), message: null };
}

/**
 * Món rẻ nhất mà có quán bán trong mức: dùng khi không món nào có giá tối đa dưới mức (mức một bữa rất thấp). Xếp theo
 * giá thấp nhất, mỗi món gốc một biến thể, chỉ phần một người. Trả cả khoảng giá để câu trả lời nói thật "từ X, có quán tới Y".
 */
export function cheapestFood(perMeal: number, text = ''): { cards: RecommendationCard[]; min: number; max: number } | null {
  const res = searchCatalog({ q: text, types: ['food'], inStockOnly: true, sort: 'price_asc', diverse: true, singlePortion: true, pageSize: 50 });
  const hits = res.hits
    .filter((h) => h.item.price.min <= perMeal)
    .sort((a, b) => a.item.price.min - b.item.price.min || a.item.price.max - b.item.price.max || a.item.id.localeCompare(b.item.id))
    .slice(0, 3);
  if (hits.length === 0) return null;
  return {
    cards: withVouchers(hits.map((h) => catalogCard(h.item)), 'food'),
    min: Math.min(...hits.map((h) => h.item.price.min)),
    max: Math.max(...hits.map((h) => h.item.price.max)),
  };
}

/** Gắn ưu đãi MoMo tốt nhất (theo nền tảng và giá tối đa của món) vào từng thẻ; không có thì bỏ trống. */
export function withVouchers(cards: RecommendationCard[], category: 'food' | 'shopping'): RecommendationCard[] {
  const today = todayVN();
  return cards.map((c) => {
    const voucher = bestVoucherFor(category, c.platform_key, c.price_max, today);
    return voucher ? { ...c, voucher } : c;
  });
}
