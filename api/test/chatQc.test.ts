import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { INVEST_REPLY } from '../src/agent/router';

// QC 30/11: CHAT-crypto_advice, CHAT-whatif, CHAT-forecast
describe('trợ lý: đầu tư, nếu-thì, dự báo', () => {
  async function chat(message: string) {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo2' }).expect(201);
    return (await request(app).post('/api/chat').set({ Authorization: `Bearer ${login.body.token}` }).send({ message, session_id: 'qc' }).expect(200)).body;
  }

  it.each(['Có nên mua bitcoin 50tr không?', 'co nen mua btc 50tr ko', 'Nên đầu tư chứng khoán không?', 'Tháng này vay tín chấp 20 triệu được không?'])(
    '[CHAT-crypto_advice] từ chối lịch sự, không gợi ý mua sắm: %s',
    async (m) => {
      const r = await chat(m);
      expect(r.intent).toBe('out_of_scope');
      expect(r.recommendation_cards).toBeNull();
      expect(r.reply).toBe(INVEST_REPLY);
    },
  );

  it.each(['Nếu mua giày 500k thì sao?', 'neu mua giay 500k thi sao'])('[CHAT-whatif] trả tác động lên cuối kỳ bằng mô phỏng: %s', async (m) => {
    const r = await chat(m);
    expect(r.intent).toBe('financial_query');
    expect(r.recommendation_cards).toBeNull();
    expect(r.reply).toContain('Nếu chi thêm 500.000đ cho Mua sắm');
    const proj = r.reply.match(/cuối tháng bạn sẽ chi ([\d.]+)đ \(thay vì ([\d.]+)đ\)/);
    expect(proj).not.toBeNull();
    // Khoản đang tính phải làm dự báo tăng (trước đây đặt vào hôm nay nên bị mô phỏng bỏ qua: "X (thay vì X)")
    const n = (x: string) => Number(x.replace(/\./g, ''));
    expect(n(proj![1]!) - n(proj![2]!)).toBeGreaterThanOrEqual(400_000);
  });

  it.each(['Nếu giảm ăn uống 36.5% thì cuối tháng còn bao nhiêu?', 'nếu bớt ăn uống 36,5% thì sao'])('[CHAT-whatif %] mô phỏng với đúng phần trăm, không trả dự báo như không đổi gì: %s', async (m) => {
    const r = await chat(m);
    expect(r.reply).toContain('bớt Ăn uống 36,5%');
    const proj = r.reply.match(/bạn sẽ chi ([\d.]+)đ \(thay vì ([\d.]+)đ\)/);
    expect(proj).not.toBeNull();
    const n = (x: string) => Number(x.replace(/\./g, ''));
    expect(n(proj![1]!)).toBeLessThan(n(proj![2]!));
    // Phần Ăn uống của các ngày còn lại giảm đúng 36,5%
    const cat = r.reply.match(/Riêng Ăn uống: dự kiến ([\d.]+)đ thay vì ([\d.]+)đ/);
    expect(cat).not.toBeNull();
    expect(n(cat![1]!)).toBeLessThan(n(cat![2]!));
  });

  it('[CHAT-whatif %] giảm ngân sách theo phần trăm: tính trên ngân sách hiện tại của mục', async () => {
    const r = await chat('Nếu giảm ngân sách ăn uống 36,5% thì sao?');
    const m = r.reply.match(/^Nếu giảm ngân sách Ăn uống 36,5%, tức ([\d.]+)đ \(từ ([\d.]+)đ xuống ([\d.]+)đ\)/);
    expect(m).not.toBeNull();
    const n = (x: string) => Number(x.replace(/\./g, ''));
    expect(n(m![1]!)).toBe(Math.round((n(m![2]!) * 0.365) / 1000) * 1000);
    expect(n(m![3]!)).toBe(n(m![2]!) - n(m![1]!));
  });

  // Không mở đầu bằng "Chưa đủ." cho câu dự báo (QC 02/12 vòng 7, C01, G9)
  it.each(['Dự báo cuối tháng?', 'du bao cuoi thang'])('[CHAT-forecast] trả chi dự kiến cuối kỳ, không phải số dư tĩnh: %s', async (m) => {
    const r = await chat(m);
    expect(r.intent).toBe('financial_query');
    expect(r.reply).toMatch(/bạn sẽ chi [\d.]+đ, ngân sách chi tiêu là [\d.]+đ \(tổng [\d.]+đ trừ [\d.]+đ hóa đơn cố định\)/);
    expect(r.reply).not.toMatch(/^(Đủ|Chưa đủ)\./);
    expect(r.reply).not.toMatch(/linh hoạt|khả năng giữ/i);
  });
  // Câu có/không về việc vượt: câu đầu là "Có, … vượt X" / "Không, … còn dư X" theo dự báo (QC vòng 7, C05)
  it('[CHAT-forecast] "có vượt không" trả lời có/không bằng số dự báo', async () => {
    const r = await chat('Cứ chi thế này thì cuối tháng có vượt không?');
    expect(r.intent).toBe('financial_query');
    expect(r.reply).toMatch(/^(Có, cuối tháng vượt|Không, cuối tháng bạn còn dư) [\d.]+đ/);
  });
});
