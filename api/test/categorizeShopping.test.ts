import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { catalogCategory, ruleCategory } from '../src/services/categorize';

// Linh 02/12: nói một sản phẩm ("mặt nạ 95k") phải vào Mua sắm, không phải Khác
describe('mục chi cho sản phẩm', () => {
  it.each(['mặt nạ', 'sữa tắm', 'dầu gội', 'kem dưỡng', 'nước hoa', 'sạc dự phòng', 'kem đánh răng'])('%s → Mua sắm (từ khoá)', (d) => {
    expect(ruleCategory(d)).toBe('shopping');
  });
  it.each([
    ['nồi chiên', 'shopping'],
    ['tai nghe bluetooth', 'shopping'],
    ['bún bò', 'food'],
    ['đồ chơi lego', null],
  ])('danh sách món mẫu: %s → %s', (d, want) => {
    expect(catalogCategory(d)).toBe(want);
  });
  it('chat: "mặt nạ 95k" và giọng nói "mua mặt nạ chín lăm nghìn" → thẻ ghi Mua sắm', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    const typed = (await request(app).post('/api/chat').set(H).send({ message: 'mặt nạ 95k', session_id: 's1' }).expect(200)).body;
    expect(typed.tx_change.items[0]).toMatchObject({ amount: 95_000, category: 'shopping' });
    const spoken = (await request(app).post('/api/chat').set(H).send({ message: 'mua mặt nạ chín lăm nghìn', session_id: 's2', voice: true }).expect(200)).body;
    expect(spoken.tx_change.items[0]).toMatchObject({ amount: 95_000, category: 'shopping' });
  });
});
