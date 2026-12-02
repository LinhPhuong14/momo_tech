import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BadgeVoucher, StreakBadge } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { badgeVouchers, rewardFor, voucherCode, VOUCHER_DAYS } from '../src/services/badgeVouchers';

const badge = (days: number, earned: string): StreakBadge => ({ code: `streak_${days}`, days, earned_at: `${earned}T03:00:00.000Z` });

describe('badgeVouchers', () => {
  it('bậc thưởng theo số ngày, biên đúng ở 3 / 7 / 14 / 30', () => {
    expect(rewardFor(2)).toEqual({ value: 10_000, minSpend: 50_000 });
    expect(rewardFor(3)).toEqual({ value: 10_000, minSpend: 50_000 });
    expect(rewardFor(4)).toEqual({ value: 20_000, minSpend: 80_000 });
    expect(rewardFor(7)).toEqual({ value: 20_000, minSpend: 80_000 });
    expect(rewardFor(14)).toEqual({ value: 30_000, minSpend: 120_000 });
    expect(rewardFor(30)).toEqual({ value: 50_000, minSpend: 200_000 });
    expect(rewardFor(60)).toEqual({ value: 80_000, minSpend: 300_000 });
  });

  it('mã ổn định theo người dùng + huy hiệu, khác người thì khác mã, không chứa userId', () => {
    const a = voucherCode('user-1', 'streak_7', 7);
    expect(a).toMatch(/^VN7-[0-9A-F]{6}$/);
    expect(voucherCode('user-1', 'streak_7', 7)).toBe(a);
    expect(voucherCode('user-2', 'streak_7', 7)).not.toBe(a);
    expect(a).not.toContain('user');
  });

  it('một voucher mỗi huy hiệu, mới nhất trước, hạn 30 ngày, quá hạn thì expired', () => {
    const v = badgeVouchers('u', [badge(3, '2026-10-20'), badge(7, '2026-11-28')], '2026-12-02');
    expect(v.map((x) => x.badge)).toEqual(['streak_7', 'streak_3']);
    expect(v[0]).toMatchObject<Partial<BadgeVoucher>>({ days: 7, value: 20_000, min_spend: 80_000, earned_at: '2026-11-28', expires: '2026-12-28', expired: false, sample: true, title: 'Giảm 20.000đ khi trả bằng MoMo' });
    expect(VOUCHER_DAYS).toBe(30);
    expect(v[1]).toMatchObject({ earned_at: '2026-10-20', expires: '2026-11-19', expired: true });
  });

  it('đúng ngày hết hạn vẫn còn dùng được', () => {
    expect(badgeVouchers('u', [badge(3, '2026-11-02')], '2026-12-02')[0]!.expired).toBe(false);
    expect(badgeVouchers('u', [badge(3, '2026-11-02')], '2026-12-03')[0]!.expired).toBe(true);
  });

  it('chưa có huy hiệu thì không có voucher', () => {
    expect(badgeVouchers('u', [], '2026-12-02')).toEqual([]);
  });
});

describe('API /api/streak: voucher theo huy hiệu', () => {
  let app: ReturnType<typeof createApp>['app'];
  const D = { 'x-demo-user': 'demo2' };
  const get = () => request(app).get('/api/streak').set(D).expect(200);
  beforeEach(() => {
    app = createApp({ cfg: loadConfig({ DEMO_MODE: 'true' }) }).app;
  });

  it('đạt huy hiệu mới là có thêm đúng một voucher, đọc lại không đổi mã', async () => {
    const s0 = (await get()).body;
    expect(s0.vouchers.map((v: BadgeVoucher) => v.badge)).toEqual(['streak_3']);
    await request(app).post('/api/transactions').set(D).send({ amount: 50_000, category: 'food' }).expect(201);
    const s1 = (await get()).body;
    expect(s1.just_earned).toEqual(['streak_7']);
    expect(s1.vouchers.map((v: BadgeVoucher) => v.badge).sort()).toEqual(['streak_3', 'streak_7']);
    const v7 = s1.vouchers.find((v: BadgeVoucher) => v.badge === 'streak_7');
    expect(v7).toMatchObject({ value: 20_000, min_spend: 80_000, expired: false, sample: true });
    expect((await get()).body.vouchers.find((v: BadgeVoucher) => v.badge === 'streak_7').code).toBe(v7.code);
  });
});
