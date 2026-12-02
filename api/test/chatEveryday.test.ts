import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { routeMessage } from '../src/agent/router';
import { createApp } from '../src/app';
import { addressOf, feelingOf, isPushback, splitAsk, withAddress } from '../src/chat/everyday';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';

/** QC 01/12 góc nhìn người dùng: các câu đời thường trước đây bị từ chối hoặc hiểu sai. */
describe('định tuyến câu đời thường', () => {
  it.each([
    ['hạn mức là gì vậy cháu', 'about'],
    ['bạn là ai vậy', 'about'],
    ['bạn là người thật hay bot', 'about'],
    ['dữ liệu của mình ai xem được', 'about'],
    ['đọc to lên được không', 'about'],
    ['số điện thoại tổng đài là gì', 'about'],
    ['app này có lấy tiền của chú không', 'about'],
    ['xoá hết dữ liệu của mình', 'about'],
    ['làm sao để đặt ngân sách', 'about'],
    ['làm sao để giữ được streak', 'about'],
    ['mình hết tiền rồi chán quá', 'feeling'],
    ['mình đang nợ nần', 'feeling'],
    ['bạn nói sai rồi', 'pushback'],
    ['mình không tin con số này', 'pushback'],
    ['chia tien lau 4 nguoi 1tr2', 'split'],
    ['vậy giờ mình nên làm gì', 'advice'],
    ['co cach nao chi it hon khong', 'tips'],
    ['an 50k ghi lai di', 'capture'],
    ['tien nha 1tr5 ghi hong', 'capture'],
  ])('%s → %s', (m, kind) => expect(routeMessage(m, [])).toBe(kind));

  it.each(['ăn uống hết tiền chưa', 'xoá khoản cà phê 45k', 'sửa khoản sai thành 40k', 'tháng này còn bao nhiêu', 'đặt ngân sách ăn uống 3 triệu'])('không bắt nhầm: %s', (m) => {
    expect(['about', 'feeling', 'pushback', 'split', 'advice', 'tips']).not.toContain(routeMessage(m, []));
  });

  it('"nên làm gì" giữa cuộc trò chuyện: code trả lời, nối với khoản vừa tính thử (QC bắt bẻ AG-005)', () => {
    expect(routeMessage('vậy giờ mình nên làm gì', [{ role: 'user', content: 'nếu mua áo 300k thì sao' }])).toBe('advice');
  });

  it('nhận ra cảm xúc, phản bác, chia tiền', () => {
    expect(feelingOf('ăn uống hết tiền chưa')).toBeNull();
    expect(isPushback('sửa khoản sai thành 40k')).toBe(false);
    expect(splitAsk('chia tiền lẩu 4 người 1tr2')).toEqual({ total: 1_200_000, people: 4, title: 'Lẩu', names: [] });
    expect(splitAsk('lẩu 1tr2')).toBeNull();
  });

  it('xưng hô theo người dùng', () => {
    expect(addressOf('Chú muốn biết còn bao nhiêu tiền')).toBe('chú');
    expect(addressOf('xoá giùm chú khoản đó')).toBe('chú');
    expect(addressOf('cô ấy nói gì')).toBeNull();
    expect(addressOf('tháng này còn bao nhiêu')).toBeNull();
    expect(withAddress('Bạn còn 1.400.000đ. Bạn muốn xem tiếp không?', 'chú')).toBe('Chú còn 1.400.000đ. Chú muốn xem tiếp không?');
  });
});

describe('POST /chat trả lời câu đời thường bằng số liệu thật', () => {
  const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
  const ask = async (message: string) => (await request(app).post('/api/chat').set({ 'x-demo-user': 'demo1' }).send({ message, session_id: `e${Math.random()}` }).expect(200)).body;

  it('câu hỏi về ứng dụng không bị từ chối, không dùng chữ "AI" hay số điện thoại', async () => {
    for (const m of ['bạn là ai vậy', 'bạn là người thật hay bot', 'dữ liệu của mình ai xem được', 'số điện thoại tổng đài là gì', 'hạn mức là gì vậy cháu']) {
      const r = await ask(m);
      expect(r.reply).not.toMatch(/chỉ giúp được|chỉ hỗ trợ|\bAI\b|\d{3}[ .]?\d{3}[ .]?\d{3,4}/);
    }
  });

  it('than hết tiền: đồng cảm trước, rồi số còn lại đúng với Tổng quan', async () => {
    const dash = (await request(app).get('/api/dashboard').set({ 'x-demo-user': 'demo1' }).expect(200)).body;
    const r = await ask('mình hết tiền rồi chán quá');
    expect(r.reply).toMatch(/^Mình hiểu/);
    const left = dash.totalLimit - dash.totalSpent;
    expect(r.reply).toContain(`${Math.abs(left).toLocaleString('vi-VN')}đ`);
  });

  it('chia tiền nhóm: tính phần mỗi người và chỉ tới Chia tiền nhóm, không ghi thành khoản chi', async () => {
    const r = await ask('chia tien lau 4 nguoi 1tr2');
    expect(r.reply).toContain('300.000đ mỗi người');
    expect(r.reply).toContain('Chia tiền nhóm');
    expect(r.tx_change ?? null).toBeNull();
    expect(r.split_draft).toEqual({
      title: 'Lau',
      total: 1_200_000,
      members: [
        { name: 'Người 2', amount: 300_000 },
        { name: 'Người 3', amount: 300_000 },
        { name: 'Người 4', amount: 300_000 },
      ],
      own_share: 300_000,
    });
  });

  it('phản bác con số: xin lỗi và chỉ chỗ xem từng khoản, không hướng dẫn xoá giao dịch', async () => {
    const r = await ask('bạn nói sai rồi');
    expect(r.reply).toMatch(/^Xin lỗi/);
    expect(r.reply).toContain('Lịch sử giao dịch');
  });

  it('nhờ ghi ở cuối câu: soạn thẻ ghi chi, mô tả không dính lời nhờ', async () => {
    const r = await ask('chú ăn phở hết 50 nghìn ghi vào đâu');
    expect(r.tx_change?.items?.[0]).toMatchObject({ amount: 50_000, category: 'food', description: 'Ăn phở' });
    expect(r.reply).toContain('Chú xem lại');
  });

  it('dự báo cuối tháng trả lời thẳng đủ hay chưa', async () => {
    const r = await ask('cuối tháng mình có đủ tiền không');
    expect(r.reply).toMatch(/^(Đủ|Chưa đủ)\./);
  });
});
