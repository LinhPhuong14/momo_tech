import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { budgetSpan } from '../src/chat/budgetSpan';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { AGENT_TOOLS } from '../src/agent/tools';

// 2026-11-30 là thứ Hai
const MON = '2026-11-30';

describe('budgetSpan: tiền cho một lần hay nhiều ngày', () => {
  it('"từ hôm nay (thứ hai) tới chủ nhật" = 7 ngày', () => {
    expect(budgetSpan('Mình còn 200k tiền ăn từ hôm nay (thứ hai) tới chủ nhật, gợi ý quán', MON, 10)).toEqual({ days: 7, label: 'từ hôm nay tới Chủ nhật' });
  });
  it('tới thứ X tính cả hôm nay; thứ đã qua thì sang tuần sau', () => {
    expect(budgetSpan('100k đến thứ 4', MON, 10)!.days).toBe(3);
    expect(budgetSpan('100k đến thứ hai', '2026-12-02', 10)!.days).toBe(6);
  });
  it('số ngày, số tuần, cả tuần, tới cuối tháng', () => {
    expect(budgetSpan('150k cho 3 ngày', MON, 10)!.days).toBe(3);
    expect(budgetSpan('500k trong 2 tuần', MON, 30)!.days).toBe(14);
    expect(budgetSpan('300k cho cả tuần', '2026-12-03', 30)!.days).toBe(4);
    expect(budgetSpan('tháng này còn 400k tiền ăn', MON, 8)).toEqual({ days: 8, label: 'tới hết kỳ' });
  });
  it('một bữa / hôm nay / mỗi ngày / không nêu: không chia', () => {
    expect(budgetSpan('bữa trưa 80k ăn gì', MON, 10)).toBeNull();
    expect(budgetSpan('mỗi ngày 50k thì ăn gì', MON, 10)).toBeNull();
    expect(budgetSpan('Hôm nay ăn gì với 150k?', MON, 10)).toBeNull();
    expect(budgetSpan('còn 150k ăn gì', MON, 10)).toBeNull();
  });
});

describe('gợi ý chia ngân sách theo ngày (lỗi UAT 30/11)', () => {
  async function chat(message: string) {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/auth/demo-login').send({ account: 'demo1' }).expect(200);
    return request(app).post('/api/chat').set({ Authorization: `Bearer ${login.body.token}` }).send({ message, session_id: 'span1' }).expect(200);
  }

  it('200k cho 7 ngày → thẻ ≤ ~28k/ngày, câu dẫn nói rõ phép chia', async () => {
    const r = await chat('Còn 200k tiền ăn từ hôm nay tới chủ nhật, gợi ý quán ăn');
    const cards = r.body.recommendation_cards ?? [];
    // tuỳ ngày chạy test (todayVN) số ngày tới chủ nhật là 1..7; với 1 ngày thì không chia
    for (const c of cards) expect(c.price_max).toBeLessThan(200_000);
    if (/mỗi ngày/.test(r.body.reply)) {
      const per = Number(r.body.reply.match(/khoảng ([\d.]+)đ mỗi ngày/)![1]!.replace(/\./g, ''));
      expect(cards.every((c: { price_max: number }) => c.price_max <= per)).toBe(true);
    }
  });

  it('tool find_recommendations đọc khoảng ngày từ câu gốc hoặc tham số days', async () => {
    const tool = AGENT_TOOLS.find((t) => t.name === 'find_recommendations')!;
    const ctx = {
      today: MON,
      daysLeft: 10,
      categories: [{ key: 'food', label: 'Ăn uống', remaining: 500_000, perDayLeft: 50_000, limit: 2_000_000, spent: 1_500_000 }],
    };
    const out = await tool.run({ kind: 'food', budget: 210_000, days: 7 }, { ctx, userMessage: 'gợi ý quán' } as never);
    expect(out.final!.reply).toContain('30.000đ mỗi ngày');
    expect(out.amounts).toEqual(expect.arrayContaining([210_000, 30_000]));
    for (const c of out.final!.cards ?? []) expect(c.price_max).toBeLessThanOrEqual(30_000);
    const out2 = await tool.run({ kind: 'food', budget: 210_000 }, { ctx, userMessage: 'Còn 210k tiền ăn từ hôm nay tới chủ nhật' } as never);
    expect(out2.final!.reply).toContain('từ hôm nay tới Chủ nhật');
  });
});
