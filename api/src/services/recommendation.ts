import { formatVND, type PlatformKey, type RecommendationCard } from '@app/shared';
import { normalizeVN } from '../lib/text';
import { todayVN } from '../lib/time';
import { searchCatalog, searchCombos, type CatalogItem } from './catalogSearch';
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

/**
 * US-04 rule 2–8 trên catalog ~5.000 mục: lọc price_max ≤ budget và còn hàng, xếp theo độ khớp từ khoá (BM25) →
 * tận dụng ngân sách → rating, mỗi món gốc chỉ lấy một biến thể, tối đa 5. Tất định và nhanh (chỉ mục dựng sẵn).
 */
export function recommend(q: RecQuery): RecResult {
  if (q.budget < (q.minBudget ?? MIN_BUDGET)) {
    return {
      cards: [],
      message: `Ngân sách ${formatVND(q.budget)} chưa đủ để gợi ý. Thử với 30.000đ trở lên, hoặc chuyển bớt tiền từ mục còn dư nhé!`,
    };
  }

  if (q.intentType === 'grocery') {
    const [best] = searchCombos(q.budget, q.text);
    if (best) {
      const card: RecommendationCard = {
        id: best.combo.id,
        type: 'combo',
        name: best.combo.name,
        thumbnail_url: best.combo.media.thumbnail_url,
        price_display: `~${formatVND(best.total)}`,
        price_max: best.total,
        platform: best.combo.platform.name,
        platform_key: best.combo.platform.key as PlatformKey,
        deeplink: best.parts[0]!.deeplink,
        rating: null,
        tag: best.combo.tags[0] ?? null,
        combo_items: best.parts.map((p, i) => ({ name: p.name, price: best.combo.items[i]!.price, deeplink: p.deeplink })),
      };
      return { cards: withVouchers([card], 'food'), message: null };
    }
  }

  const res = searchCatalog({
    q: q.text ?? '',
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
    let near = searchCatalog({ ...opts, q: q.text ?? '' });
    if (near.hits.length === 0 && q.text) near = searchCatalog({ ...opts, q: '' });
    // Chia theo ngày (minBudget) là mức trần cho từng ngày: không đưa món vượt mức
    if (near.hits.length > 0 && q.minBudget === undefined) {
      return {
        cards: withVouchers(near.hits.map((h) => catalogCard(h.item)), q.intentType === 'product' ? 'shopping' : 'food'),
        message: `Chưa có món nào dưới ${formatVND(q.budget)}. Dưới ${formatVND(up)}, nhỉnh hơn mức bạn nói một chút, có ${near.hits.length} món bên dưới.`,
      };
    }
    return {
      cards: [],
      message: `Chưa có món nào dưới ${formatVND(q.budget)}. Bạn thử nâng mức lên một chút hoặc đổi sang món khác nhé!`,
    };
  }
  return { cards: withVouchers(cards, q.intentType === 'product' ? 'shopping' : 'food'), message: null };
}

/** Gắn ưu đãi MoMo tốt nhất (theo nền tảng và giá tối đa của món) vào từng thẻ; không có thì bỏ trống. */
export function withVouchers(cards: RecommendationCard[], category: 'food' | 'shopping'): RecommendationCard[] {
  const today = todayVN();
  return cards.map((c) => {
    const voucher = bestVoucherFor(category, c.platform_key, c.price_max, today);
    return voucher ? { ...c, voucher } : c;
  });
}
