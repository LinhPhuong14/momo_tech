import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { normalizeSpokenMoney } from '../src/services/spokenAmount';

// Nói qua micro (nhận dạng giọng nói của trình duyệt hay ra số bằng chữ) phải nhận cùng câu trả lời như khi gõ số
describe('trợ lý: câu nói bằng giọng trả lời giống câu gõ', () => {
  async function chat(message: string) {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    return (await request(app).post('/api/chat').set({ Authorization: `Bearer ${login.body.token}` }).send({ message, session_id: 'v' }).expect(200)).body;
  }

  it.each([
    ['nếu mua đôi giày năm trăm nghìn thì sao', 'nếu mua đôi giày 500k thì sao'],
    ['ăn trưa năm mươi nghìn thì ăn gì', 'ăn trưa 50k thì ăn gì'],
    ['chia tiền lẩu bốn người một triệu hai', 'chia tiền lẩu 4 người 1tr2'],
  ])('%s', async (spoken, typed) => {
    const [a, b] = await Promise.all([chat(spoken), chat(typed)]);
    expect(a.intent).toBe(b.intent);
    // Mô phỏng có yếu tố ngẫu nhiên theo từng bản sao demo: so phần đầu câu (số tiền người dùng nói, danh mục, loại trả lời)
    const head = (x: string) => x.split(/,|:/)[0];
    expect(head(a.reply)).toBe(head(b.reply));
  });

  it('đổi số bằng chữ nhưng không đụng chữ thường', () => {
    expect(normalizeSpokenMoney('một triệu hai')).toBe('1 triệu 2');
    expect(normalizeSpokenMoney('ba triệu bảy cho bốn người')).toBe('3 triệu 7 cho 4 người');
    expect(normalizeSpokenMoney('2 triệu năm nay')).toBe('2 triệu năm nay');
    expect(normalizeSpokenMoney('mọi người')).toBe('mọi người');
    expect(normalizeSpokenMoney('thứ năm này được chi bao nhiêu')).toBe('thứ năm này được chi bao nhiêu');
  });
});
