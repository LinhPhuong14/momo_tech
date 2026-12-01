import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';

/** QC 01/12 (CPY-123…156): lỗi đầu vào là câu tiếng Việt, không kèm tên trường hay chữ của thư viện. */
describe('thông báo lỗi đầu vào', () => {
  const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
  const H = { 'x-demo-user': 'demo1' };
  const post = async (path: string, body: unknown) => (await request(app).post(`/api${path}`).set(H).send(body as object).expect(400)).body.error;

  it.each([
    [{ amount: 0, category: 'food' }, 'Số tiền phải lớn hơn 0.'],
    [{ amount: '45k', category: 'food' }, 'Số tiền chỉ gồm chữ số, ví dụ 45000.'],
    [{ amount: 1.5, category: 'food' }, 'Số tiền phải là số nguyên, không có phần lẻ.'],
    [{ amount: 2_000_000_000, category: 'food' }, 'Mỗi khoản tối đa 1 tỷ đồng.'],
    [{ amount: 1000, category: 'xyz' }, 'Lựa chọn chưa đúng. Hãy chọn một mục trong danh sách.'],
  ])('POST /transactions %j', async (body, message) => {
    const e = await post('/transactions', body);
    expect(e.message).toBe(message);
    expect(e.message).not.toMatch(/^[a-z_.]+:|Invalid|Too |expected|\/\^/);
  });

  it('chat rỗng và quá dài', async () => {
    expect((await post('/chat', { message: '' })).message).toMatch(/nhập nội dung/);
    expect((await post('/chat', { message: 'a'.repeat(501) })).message).toMatch(/rút gọn dưới 500 ký tự/);
  });

  it('câu tự viết trong schema giữ nguyên, bỏ tên trường', async () => {
    const e = await post('/auth/register', { name: 'A', email: 'a@b.co', password: '1' });
    expect(e.message).toBe('Mật khẩu tối thiểu 6 ký tự.');
  });

  it('tháng sai dạng', async () => {
    const r = await request(app).get('/api/transactions?month=abc').set(H).expect(400);
    expect(r.body.error.message).toMatch(/^Tháng/);
    expect(r.body.error.message).not.toMatch(/\/\^|month:/);
  });
});
