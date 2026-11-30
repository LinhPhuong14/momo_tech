import type { CategoryKey, MomoVoucher, PlatformKey } from '@app/shared';
import dataset from '../data/vouchers.json' with { type: 'json' };

/**
 * Ưu đãi thanh toán bằng MoMo cho phần gợi ý, thẻ gợi ý và "Tính thử". Hàm thuần: chọn ưu đãi theo danh mục / nền tảng,
 * còn hạn, đủ đơn tối thiểu; số tiền giảm do code tính. Dữ liệu hiện là MẪU (verified=false → sample=true).
 */

interface Row {
  id: string;
  title: string;
  description: string;
  category: CategoryKey | null;
  platform_key: PlatformKey | null;
  min_spend: number;
  discount: { type: 'percent'; value: number; max: number } | { type: 'amount'; value: number };
  expires: string;
  deeplink: string;
  verified: boolean;
}

const ROWS = (dataset as { items: Row[] }).items;

export function savingFor(r: Pick<Row, 'discount' | 'min_spend'>, amount: number): number {
  if (amount < r.min_spend) return 0;
  const d = r.discount;
  if (d.type === 'amount') return Math.min(d.value, amount);
  return Math.min(d.max, Math.floor((amount * d.value) / 100 / 1000) * 1000);
}

const toView = (r: Row, saving: number | null): MomoVoucher => ({
  id: r.id,
  title: r.title,
  description: r.description,
  category: r.category,
  platform_key: r.platform_key,
  min_spend: r.min_spend,
  saving,
  expires: r.expires,
  deeplink: r.deeplink,
  sample: !r.verified,
});

export interface VoucherQuery {
  category: CategoryKey;
  today: string;
  /** Số tiền giao dịch; có thì chỉ lấy ưu đãi đủ đơn tối thiểu và tính số tiền giảm. */
  amount?: number;
  /** Nền tảng của món gợi ý; ưu đãi riêng nền tảng khác bị bỏ. */
  platformKey?: string;
  limit?: number;
}

export function matchVouchers(q: VoucherQuery, rows: Row[] = ROWS): MomoVoucher[] {
  const out = rows
    .filter((r) => r.expires >= q.today && r.category === q.category)
    // Ưu đãi riêng một nền tảng chỉ áp cho món của đúng nền tảng đó.
    .filter((r) => !r.platform_key || !q.platformKey || r.platform_key === q.platformKey)
    .map((r) => ({ r, saving: q.amount === undefined ? null : savingFor(r, q.amount) }))
    .filter((x) => x.saving === null || x.saving > 0)
    .sort((a, b) => (b.saving ?? 0) - (a.saving ?? 0) || a.r.min_spend - b.r.min_spend);
  return out.slice(0, q.limit ?? 3).map((x) => toView(x.r, x.saving));
}

/** Ưu đãi tốt nhất cho một món gợi ý (theo giá tối đa của món). */
export function bestVoucherFor(category: CategoryKey, platformKey: string, price: number, today: string): MomoVoucher | null {
  return matchVouchers({ category, platformKey, amount: price, today, limit: 1 })[0] ?? null;
}
