import { createHash } from 'node:crypto';
import { BADGE_VOUCHER_DAYS, badgeVoucherReward, type BadgeVoucher, type StreakBadge } from '@app/shared';
import { addDays, todayVN } from '../lib/time';

/**
 * Voucher tặng khi đạt huy hiệu chuỗi ngày (Linh 02/12): mỗi huy hiệu một voucher, mốc càng xa giá trị càng cao.
 * Hàm thuần, không lưu thêm gì: voucher suy ra từ huy hiệu đã lưu (ngày đạt, số ngày), mã ổn định theo người dùng
 * và huy hiệu nên đọc lại bao nhiêu lần cũng ra cùng một mã. Đây là ưu đãi MINH HOẠ (sample), chưa nối kho voucher
 * thật của MoMo; web phải ghi rõ điều đó.
 */

/** Hạn dùng tính từ ngày đạt huy hiệu; bậc thưởng nằm ở shared để web hiện trước phần thưởng của mốc chưa đạt. */
export const VOUCHER_DAYS = BADGE_VOUCHER_DAYS;
export const rewardFor = badgeVoucherReward;

/** Mã hiển thị: VN<số ngày>-<6 ký tự> từ băm userId + mã huy hiệu (không đoán ngược ra userId). */
export function voucherCode(userId: string, badge: string, days: number): string {
  const h = createHash('sha256').update(`${userId}|${badge}`).digest('hex').slice(0, 6).toUpperCase();
  return `VN${days}-${h}`;
}

/** Voucher của các huy hiệu đã đạt, mới nhất trước. `today` theo giờ VN để biết voucher nào đã hết hạn. */
export function badgeVouchers(userId: string, badges: StreakBadge[], today: string): BadgeVoucher[] {
  return badges
    .map((b) => {
      const earned = todayVN(new Date(b.earned_at));
      const expires = addDays(earned, VOUCHER_DAYS);
      const { value, minSpend } = rewardFor(b.days);
      return {
        code: voucherCode(userId, b.code, b.days),
        badge: b.code,
        days: b.days,
        title: `Giảm ${value.toLocaleString('vi-VN')}đ khi trả bằng MoMo`,
        value,
        min_spend: minSpend,
        earned_at: earned,
        expires,
        expired: today > expires,
        sample: true as const,
      };
    })
    .sort((a, b) => b.earned_at.localeCompare(a.earned_at) || b.days - a.days);
}
