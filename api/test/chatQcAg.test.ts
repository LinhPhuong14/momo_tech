import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { adviceFast, savingsFast } from '../src/agent/router';
import { createApp } from '../src/app';
import { buildFinanceContext } from '../src/chat/context';
import { addressFromHistory, isWhy, savingsAsk, whyReply } from '../src/chat/everyday';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';

// QC 01/12 góc nhìn người dùng: các câu cần ngữ cảnh khi không có agent (bản thử, LLM lỗi)
describe('trợ lý không có agent: câu nối tiếp', () => {
  async function session() {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const sid = `ag${Math.random().toString(36).slice(2, 8)}`;
    return async (message: string, pending?: string) =>
      (
        await request(app)
          .post('/api/chat')
          .set({ Authorization: `Bearer ${login.body.token}` })
          .send({ message, session_id: sid, ...(pending ? { pending_proposal_id: pending } : {}) })
          .expect(200)
      ).body;
  }

  it('AG-005/AG-018: "vậy giờ mình nên làm gì" giữa cuộc trò chuyện không bị từ chối', async () => {
    const chat = await session();
    await chat('tháng này mình còn bao nhiêu tiền vậy');
    const r = await chat('vậy giờ mình nên làm gì');
    expect(r.intent).toBe('financial_query');
    expect(r.reply).not.toContain('chỉ giúp được về ngân sách');
    const chu = await chat('chú phải làm gì bây giờ');
    expect(chu.reply).not.toContain('chỉ giúp được về ngân sách');
  });

  it('"đồng ý" khi không có gì chờ xác nhận thì nói rõ, không từ chối', async () => {
    const chat = await session();
    const r = await chat('đồng ý');
    expect(r.reply).toContain('không có thay đổi nào đang chờ');
  });

  it('AG-049: "tại sao lại vậy" sau câu về một danh mục thì giải thích danh mục đó', async () => {
    const chat = await session();
    await chat('ăn uống còn bao nhiêu');
    const r = await chat('tại sao lại vậy');
    expect(r.reply).toMatch(/^Ăn uống/);
  });

  it('AG-015/016: xưng "chú" ở lượt trước thì lượt sau vẫn gọi "chú"', async () => {
    const chat = await session();
    await chat('Chú muốn biết còn bao nhiêu tiền');
    const r = await chat('hạn mức là gì vậy cháu');
    expect(r.reply).toContain('chú định chi');
    expect(r.reply).not.toMatch(/\bbạn\b/);
  });

  it('AG-002: câu tổng quan nói số còn lại trước, nêu mục sắp hết kèm số', async () => {
    const chat = await session();
    const r = await chat('tháng này mình còn bao nhiêu tiền vậy');
    expect(r.reply).toMatch(/^Tháng này bạn còn [\d.]+đ \(đã chi [\d.]+đ trên [\d.]+đ\)/);
    expect(r.reply).not.toContain(' / ');
  });

  it('AG-027: "mấy bữa nay ăn nhiều quá" so với 7 ngày trước đó', async () => {
    const chat = await session();
    const r = await chat('may bua nay an nhieu qua');
    expect(r.reply).toMatch(/^7 ngày gần nhất .* cho Ăn uống\./);
    expect(r.reply).toMatch(/7 ngày trước đó/);
  });
});

describe('nên làm gì, để dành: có bảng xem trước', () => {
  it('mục đang vượt và có mục còn dư → đề xuất chuyển hạn mức kèm bảng xác nhận', async () => {
    const repo = new MemoryRepo();
    const ctx0 = await buildFinanceContext(repo, 'u_demo1');
    const ent = ctx0.categories.find((c) => c.key === 'entertainment')!;
    await repo.addTransactions([{ userId: 'u_demo1', amount: (ent.remaining ?? 0) + 120_000, category: 'entertainment', merchant: null, date: ctx0.today, description: 't', isIncome: false }]);
    const ctx = await buildFinanceContext(repo, 'u_demo1');
    const r = adviceFast(ctx, 'giờ mình nên làm gì');
    expect(r.reply).toMatch(/^Giải trí đang vượt 120\.000đ/);
    expect(r.budgetChange?.transfer).toBe(true);
    expect(r.budgetChange?.items.find((i) => i.key === 'entertainment')?.remaining_after).toBe(0);
  });

  it('AG-031: để dành vừa sức trong kỳ này → một phương án, có bảng hạ hạn mức', async () => {
    const ctx = await buildFinanceContext(new MemoryRepo(), 'u_demo1');
    const r = savingsFast(ctx, 'tao muon tiet kiem 200k thang nay');
    expect(r.reply).toMatch(/^Để dành 200\.000đ trong tháng này, cách nhẹ nhất là bớt /);
    expect(r.budgetChange?.total_current! - r.budgetChange?.total_proposed!).toBe(200_000);
    // Không hạ hạn mức xuống dưới số đã chi
    expect(r.budgetChange?.items.every((i) => i.remaining_after >= 0)).toBe(true);
  });

  it('để dành quá sức trong kỳ này → nói thẳng và gợi ý mức làm được', async () => {
    const ctx = await buildFinanceContext(new MemoryRepo(), 'u_demo1');
    const r = savingsFast(ctx, 'muốn tiết kiệm 5 triệu tháng này');
    expect(r.budgetChange).toBeUndefined();
    expect(r.reply).toContain('thì chưa đủ');
  });

  it('đọc mục tiêu để dành; "nếu" hay câu hỏi nghĩa thì không', () => {
    expect(savingsAsk('Muốn để dành 3 triệu trong 2 tháng thì sao?')).toEqual({ amount: 3_000_000, months: 2, current: false });
    expect(savingsAsk('tiết kiệm 1 triệu tháng này')).toEqual({ amount: 1_000_000, months: 1, current: true });
    expect(savingsAsk('tiết kiệm là gì')).toBeNull();
    expect(savingsAsk('nếu tiết kiệm 1 triệu thì sao')).toBeNull();
  });

  it('nhận câu "tại sao"; xưng hô lấy từ lượt gần nhất', () => {
    expect(isWhy('tại sao lại vậy')).toBe(true);
    expect(isWhy('sao vậy')).toBe(true);
    expect(isWhy('tại sao ăn uống vượt')).toBe(false);
    expect(addressFromHistory([{ role: 'user', content: 'Cô muốn hỏi chút' }, { role: 'assistant', content: '...' }])).toBe('cô');
    expect(whyReply({ categories: [], daysLeft: 3 } as never, null).reply).toContain('con số nào');
  });
});
