import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { classifyVoice, recognizeProduct, ruleVoiceIntent } from '../src/services/voiceIntent';

// Câu nói qua micro: tách ý định và nhận diện món (Linh 02/12)
describe('phân loại câu nói', () => {
  it.each([
    ['mình vừa mua tai nghe hai triệu', 'capture', true],
    ['trà sữa ba mươi lăm nghìn', 'capture', false],
    ['nếu mua tai nghe hai triệu thì sao', 'whatif', true],
    ['có nên mua giày năm trăm nghìn không', 'whatif', true],
    ['gợi ý tai nghe dưới hai triệu', 'search', true],
    ['tháng này còn bao nhiêu', 'question', true],
    ['đặt ngân sách ăn uống ba triệu', 'budget_change', true],
  ])('%s → %s (chắc: %s)', (text, intent, confident) => {
    expect(ruleVoiceIntent(text)).toEqual({ intent, confident });
  });

  it('nhận diện món: bỏ số tiền và lời đệm, khớp danh mục mẫu; câu không có món thì không khớp bừa', () => {
    expect(recognizeProduct('nếu mua tai nghe hai triệu thì sao')).toMatchObject({ text: 'tai nghe', match: { name: expect.stringMatching(/^Tai nghe/) } });
    expect(recognizeProduct('mình vừa ăn phở năm mươi nghìn')?.match?.name).toMatch(/Phở/);
    expect(recognizeProduct('mua cái này năm trăm nghìn')?.match ?? null).toBeNull();
  });

  it('không có model (bản thử): dùng luật, số tiền đọc từ chữ', async () => {
    const v = await classifyVoice(undefined, 'tai nghe hai triệu');
    expect(v).toMatchObject({ intent: 'capture', amount: 2_000_000, confident: false, source: 'rule' });
  });
});

describe('chat: câu đến từ micro', () => {
  async function chat(message: string, voice: boolean) {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    return (await request(app).post('/api/chat').set({ Authorization: `Bearer ${login.body.token}` }).send({ message, session_id: 'v', voice }).expect(200)).body;
  }

  it('"gợi ý tai nghe dưới hai triệu" nói qua micro → thẻ gợi ý sản phẩm', async () => {
    const r = await chat('gợi ý tai nghe dưới hai triệu', true);
    expect(r.intent).toBe('recommendation_query');
  });

  it('"có nên mua giày năm trăm nghìn không" nói qua micro → tính thử bằng mô phỏng', async () => {
    const r = await chat('có nên mua giày năm trăm nghìn không', true);
    expect(r.reply).toMatch(/^Nếu chi thêm 500\.000đ cho Mua sắm/);
  });

  it('POST /api/voice/intent trả ý định và món', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const r = (await request(app).post('/api/voice/intent').set({ 'x-demo-user': 'demo1' }).send({ text: 'mình vừa mua tai nghe hai triệu' }).expect(200)).body;
    expect(r).toMatchObject({ intent: 'capture', amount: 2_000_000, confident: true, product: { text: 'tai nghe' } });
  });
});
