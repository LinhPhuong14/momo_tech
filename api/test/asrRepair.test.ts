import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { repairAsr } from '../src/services/asrRepair';
import { classifyVoice, pickTranscript } from '../src/services/voiceIntent';

// Linh 02/12: lớp đoán ý cho câu nhận dạng giọng nói nghe nhầm
describe('sửa chữ nghe nhầm', () => {
  it.each([
    ['trà xữa ba lăm nhìn', 'trà sữa ba lăm nghìn'],
    ['đổ săng tám chục', 'đổ xăng tám chục'],
    ['chà sữa 35 ca', 'trà sữa 35 k'],
    ['ca phế sữa 30 nghìn', 'cà phê sữa 30 nghìn'],
    ['tiền điện một chịu hai', 'tiền điện một triệu hai'],
    ['giải chí 200k', 'giải trí 200k'],
    ['tăng ngân xách ăn uống thêm hai trăm', 'tăng ngân sách ăn uống thêm hai trăm'],
  ])('%s → %s', (heard, want) => {
    expect(repairAsr(heard).text).toBe(want);
  });

  it.each(['sáng nay ăn phở 40k', 'thứ năm đi xem phim', 'mặt nạ chín lăm nghìn', 'tra sua 35k'])('không đổi câu đúng hoặc gõ tay: %s', (t) => {
    expect(repairAsr(t)).toEqual({ text: t, fixes: [] });
  });
});

describe('chọn bản nghe hợp lý nhất (n-best)', () => {
  it('bản đầu vô nghĩa, bản sau có món và số tiền → chọn bản sau', () => {
    expect(pickTranscript('cà phê bả lẩm nghĩ', ['cà phê ba lăm nghìn']).text).toBe('cà phê ba lăm nghìn');
  });
  it('bằng điểm thì giữ bản đầu', () => {
    expect(pickTranscript('trà sữa 35k', ['trà sữa 36k']).text).toBe('trà sữa 35k');
  });
  it('classifyVoice trả câu đã hiểu và chỗ sửa', async () => {
    const v = await classifyVoice(undefined, 'trà xữa ba lăm nhìn');
    expect(v).toMatchObject({ intent: 'capture', amount: 35_000, heard: 'trà xữa ba lăm nhìn', text: 'trà sữa ba lăm nghìn' });
    expect(v.fixes).toContainEqual({ from: 'trà xữa', to: 'trà sữa' });
  });
});

describe('API', () => {
  async function auth() {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    return { app, H: { Authorization: `Bearer ${login.body.token}` } };
  }
  it('/voice/intent nhận alternatives, trả text và fixes', async () => {
    const { app, H } = await auth();
    const r = (await request(app).post('/api/voice/intent').set(H).send({ text: 'đổ săng tám chục', alternatives: ['đỗ xăng tám chục'] }).expect(200)).body;
    expect(r).toMatchObject({ intent: 'capture', amount: 80_000, text: 'đổ xăng tám chục' });
  });
  it('chat giọng nói: thẻ ghi theo câu đã sửa, trả voice_text', async () => {
    const { app, H } = await auth();
    const r = (await request(app).post('/api/chat').set(H).send({ message: 'trà xữa ba lăm nhìn', session_id: 'v', voice: true }).expect(200)).body;
    expect(r.voice_text).toBe('trà sữa ba lăm nghìn');
    expect(r.tx_change.items[0]).toMatchObject({ amount: 35_000, description: 'Trà sữa', category: 'food' });
  });
  it('chat gõ tay: không có voice_text', async () => {
    const { app, H } = await auth();
    const r = (await request(app).post('/api/chat').set(H).send({ message: 'trà sữa 35k', session_id: 't' }).expect(200)).body;
    expect(r.voice_text).toBeUndefined();
  });
});
