import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { recommend } from '../src/services/recommendation';
import { matchVouchers, savingFor } from '../src/services/vouchers';

const TODAY = '2026-11-30';
const H = { 'x-demo-user': 'demo1' };

describe('ưu đãi MoMo', () => {
  it('tính số tiền giảm: phần trăm có trần, số tiền cố định, dưới đơn tối thiểu thì 0', () => {
    expect(savingFor({ min_spend: 80_000, discount: { type: 'percent', value: 15, max: 30_000 } }, 100_000)).toBe(15_000);
    expect(savingFor({ min_spend: 80_000, discount: { type: 'percent', value: 15, max: 30_000 } }, 500_000)).toBe(30_000);
    expect(savingFor({ min_spend: 120_000, discount: { type: 'amount', value: 20_000 } }, 150_000)).toBe(20_000);
    expect(savingFor({ min_spend: 120_000, discount: { type: 'amount', value: 20_000 } }, 100_000)).toBe(0);
  });

  it('chọn theo danh mục, nền tảng, còn hạn; tiết kiệm nhiều nhất trước; đánh dấu dữ liệu mẫu', () => {
    const food = matchVouchers({ category: 'food', today: TODAY, amount: 150_000 });
    expect(food.length).toBeGreaterThan(0);
    expect(food.every((v) => v.category === 'food' && v.sample)).toBe(true);
    expect(food.map((v) => v.saving)).toEqual([...food.map((v) => v.saving)].sort((a, b) => b! - a!));
    const grab = matchVouchers({ category: 'food', today: TODAY, amount: 150_000, platformKey: 'grabfood' });
    expect(grab.some((v) => v.platform_key === 'shopeefood')).toBe(false);
    expect(matchVouchers({ category: 'food', today: '2027-07-01', amount: 150_000 })).toEqual([]);
    expect(matchVouchers({ category: 'food', today: TODAY, amount: 10_000 })).toEqual([]);
  });

  it('thẻ gợi ý có voucher khớp nền tảng và giá; /suggestions và /simulate trả kèm ưu đãi', async () => {
    const r = recommend({ intentType: 'food', budget: 150_000 });
    const withV = r.cards.filter((c) => c.voucher);
    expect(withV.length).toBeGreaterThan(0);
    for (const c of withV) {
      expect(c.voucher!.saving).toBeGreaterThan(0);
      expect(c.voucher!.platform_key === null || c.voucher!.platform_key === c.platform_key).toBe(true);
    }
    const app = createApp({ cfg: loadConfig() }).app;
    const s = await request(app).get('/api/suggestions').query({ category: 'food', budget: 150_000 }).set(H).expect(200);
    expect(s.body.vouchers.length).toBeGreaterThan(0);
    const sim = await request(app).post('/api/simulate').set(H).send({ amount: 300_000, category: 'shopping' }).expect(200);
    expect(sim.body.vouchers[0]).toMatchObject({ category: 'shopping', sample: true });
    expect(sim.body.vouchers.length).toBeLessThanOrEqual(2);
  });
});
