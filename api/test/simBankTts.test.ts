import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { buildSeed, patternedHistory } from '../src/data/seed';
import { MemoryRepo } from '../src/data/memoryRepo';
import type { TransactionRow } from '../src/data/types';
import { buildTts } from '../src/external/tts';
import { addDays, cycleOf, weekdayOf } from '../src/lib/time';
import { confirmPending, holderMatches, simulatedBalance, startPending } from '../src/services/bankLink';
import { simulatePeriod } from '../src/services/spendSim';

const H = { 'x-demo-user': 'demo1' };
const rows = (xs: Omit<TransactionRow, 'id' | 'userId'>[]): TransactionRow[] => xs.map((x, i) => ({ ...x, id: String(i), userId: 'u' }));
const budgets = buildSeed('demo1', 'u', '2026-11-12').budgets['2026-11']!;

describe('simulatePeriod: mô phỏng theo nhịp chi', () => {
  // Lịch sử thuần có nhịp: không có giao dịch kỳ này để thấy rõ nhịp.
  const today = '2026-11-03';
  const hist = rows(patternedHistory('2026-07-01', '2026-11-02'));
  const r = simulatePeriod({ userId: 'u', today, cycle: cycleOf(1), budgets, txns: hist });
  const future = r.days.filter((d) => d.actual === null);

  it('học từ lịch sử và không chia đều theo ngày', () => {
    expect(r.source).toBe('history');
    expect(r.days.at(-1)!.date).toBe('2026-11-30');
    const weekend = future.filter((d) => d.weekday === 0 || d.weekday === 6);
    const weekday = future.filter((d) => d.weekday >= 1 && d.weekday <= 4);
    const avg = (xs: { expected: number }[]) => xs.reduce((s, d) => s + d.expected, 0) / xs.length;
    expect(avg(weekend)).toBeGreaterThan(avg(weekday) * 1.5);
    expect(new Set(future.map((d) => d.allowance)).size).toBeGreaterThan(2);
    expect(r.allowance.weekend!).toBeGreaterThan(r.allowance.weekday!);
    expect(r.patterns.weekendRatio!).toBeGreaterThanOrEqual(1.5);
    expect(r.highlights.join(' ')).toContain('cuối tuần');
  });

  it('khoảng 10–90% bao trung vị, cộng dồn không giảm, tất định', () => {
    for (const d of future) expect(d.low <= d.expected && d.expected <= d.high).toBe(true);
    for (let i = 1; i < r.days.length; i++) expect(r.days[i]!.cumExpected).toBeGreaterThanOrEqual(r.days[i - 1]!.cumExpected);
    expect(r.low <= r.projected && r.projected <= r.high).toBe(true);
    const again = simulatePeriod({ userId: 'u', today, cycle: cycleOf(1), budgets, txns: hist });
    expect(again.projected).toBe(r.projected);
  });

  it('hoá đơn định kỳ rơi đúng ngày, không cộng vào chi linh hoạt', () => {
    const bill = r.days.find((d) => d.date === '2026-11-05')!;
    expect(bill.bills).toBe(720_000);
    expect(r.patterns.recurring.map((b) => b.date)).toEqual(['2026-11-05', '2026-11-10', '2026-11-15']);
  });

  it('mức nên chi theo nhịp cộng lại không quá phần ngân sách còn lại', () => {
    const sum = future.reduce((s, d) => s + (d.allowance ?? 0), 0);
    expect(sum).toBeLessThanOrEqual(r.flexibleBudget! - r.spentSoFar);
    expect(sum).toBeGreaterThan((r.flexibleBudget! - r.spentSoFar) * 0.95);
  });

  it('khoản dự định chi làm tăng dự kiến và rơi đúng ngày', () => {
    const p = simulatePeriod({ userId: 'u', today, cycle: cycleOf(1), budgets, txns: hist, planned: { amount: 3_000_000, category: 'shopping', date: '2026-11-20' } });
    expect(p.days.find((d) => d.date === '2026-11-20')!.planned).toBe(3_000_000);
    expect(p.projected).toBeGreaterThan(r.projected + 2_000_000);
    expect(p.overProb!).toBeGreaterThan(r.overProb!);
    expect(p.planned?.label).toBe('Mua sắm');
  });

  it('lịch sử ít thì dùng nhịp phổ biến, cuối tuần vẫn cao hơn', () => {
    const few = rows([{ amount: 100_000, category: 'food', merchant: null, date: '2026-11-02', description: null, isIncome: false }]);
    const d = simulatePeriod({ userId: 'u', today, cycle: cycleOf(1), budgets, txns: few });
    expect(d.source).toBe('default');
    const fut = d.days.filter((x) => x.actual === null);
    const sat = fut.filter((x) => weekdayOf(x.date) === 6).map((x) => x.allowance!);
    const tue = fut.filter((x) => weekdayOf(x.date) === 2 && x.date > addDays(today, 3)).map((x) => x.allowance!);
    expect(Math.min(...sat)).toBeGreaterThan(Math.max(...tue));
  });

  it('kỳ tới: mô phỏng trọn kỳ, chưa có ngày đã qua, hoá đơn chuyển sang kỳ sau', () => {
    const n = simulatePeriod({ userId: 'u', today: '2026-11-30', cycle: cycleOf(1), budgets, txns: rows(patternedHistory('2026-07-01', '2026-11-29')), target: 'next' });
    expect(n.target).toBe('next');
    expect(n.period.start).toBe('2026-12-01');
    expect(n.days).toHaveLength(31);
    expect(n.days.every((d) => d.actual === null)).toBe(true);
    expect(n.spentSoFar).toBe(0);
    expect(n.allowance.today).toBeNull();
    expect(n.patterns.recurring.map((b) => b.date)).toEqual(['2026-12-05', '2026-12-10', '2026-12-15']);
  });

  it('API /simulate/period: chạy với demo1, chặn ngày ngoài kỳ', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }) });
    const res = await request(app).post('/api/simulate/period').set(H).send({}).expect(200);
    expect(res.body.source).toBe('history');
    expect(res.body.days.length).toBeGreaterThan(27);
    await request(app).post('/api/simulate/period').set(H).send({ planned: { amount: 100_000, category: 'food', date: '2000-01-01' } }).expect(400);
    const next = await request(app).post('/api/simulate/period').set(H).send({ target: 'next' }).expect(200);
    expect(next.body.target).toBe('next');
    expect(next.body.spentSoFar).toBe(0);
  });
});

describe('liên kết ngân hàng mô phỏng', () => {
  const secret = 'test-secret-test-secret';
  it('OTP ký HMAC: đúng thì qua, sai / hết hạn / người khác thì chặn', () => {
    const p = startPending(secret, 'u1', 'VCB', '6789', 1000);
    expect(confirmPending(secret, 'u1', p.pendingId, p.demoOtp, 1010)).toEqual({ ok: true, bankCode: 'VCB', last4: '6789' });
    const wrong = p.demoOtp === '000000' ? '111111' : '000000';
    expect(confirmPending(secret, 'u1', p.pendingId, wrong, 1010)).toEqual({ ok: false, code: 'wrong_otp' });
    expect(confirmPending(secret, 'u2', p.pendingId, p.demoOtp, 1010)).toEqual({ ok: false, code: 'invalid_pending' });
    expect(confirmPending(secret, 'u1', p.pendingId, p.demoOtp, 1000 + 301)).toEqual({ ok: false, code: 'expired' });
    expect(confirmPending('other-secret-other-secret', 'u1', p.pendingId, p.demoOtp, 1010).ok).toBe(false);
  });

  it('số dư mô phỏng ổn định trong ngày, trong khoảng hợp lý, so tên không dấu', () => {
    const a = simulatedBalance('u', 'TCB', '1234', '2026-11-30');
    expect(simulatedBalance('u', 'TCB', '1234', '2026-11-30')).toBe(a);
    expect(a).toBeGreaterThan(1_800_000);
    expect(a).toBeLessThan(65_000_000);
    expect(a % 1000).toBe(0);
    expect(holderMatches('NGUYEN MINH ANH', 'Nguyễn Minh Anh')).toBe(true);
    expect(holderMatches('TRAN VAN B', 'Nguyễn Minh Anh')).toBe(false);
  });

  it('API: liên kết, liệt kê có số dư, chặn trùng, huỷ', async () => {
    const repo = new MemoryRepo();
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo });
    const empty = (await request(app).get('/api/banks').set(H).expect(200)).body;
    expect(empty.linked).toEqual([]);
    expect(empty.banks.length).toBeGreaterThan(5);
    await request(app).post('/api/banks/link/start').set(H).send({ bankCode: 'VCB', accountNumber: '0123456789', holderName: 'TRAN VAN B' }).expect(400);
    await request(app).post('/api/banks/link/start').set(H).send({ bankCode: 'XXX', accountNumber: '0123456789', holderName: 'MINH ANH' }).expect(400);
    const s = (await request(app).post('/api/banks/link/start').set(H).send({ bankCode: 'VCB', accountNumber: '0123456789', holderName: 'MINH ANH' }).expect(200)).body;
    await request(app).post('/api/banks/link/confirm').set(H).send({ pendingId: s.pendingId, otp: s.demoOtp === '000000' ? '111111' : '000000' }).expect(400);
    const linked = (await request(app).post('/api/banks/link/confirm').set(H).send({ pendingId: s.pendingId, otp: s.demoOtp }).expect(201)).body;
    expect(linked.accountMask).toBe('•••• 6789');
    expect(JSON.stringify(linked)).not.toContain('0123456789');
    await request(app).post('/api/banks/link/confirm').set(H).send({ pendingId: s.pendingId, otp: s.demoOtp }).expect(409);
    const list = (await request(app).get('/api/banks').set(H).expect(200)).body;
    expect(list.linked).toHaveLength(1);
    expect(list.total).toBe(linked.balance);
    await request(app).delete(`/api/banks/${linked.id}`).set(H).expect(204);
    expect((await request(app).get('/api/banks').set(H).expect(200)).body.linked).toEqual([]);
  });
});

describe('giọng đọc tiếng Việt ở máy chủ', () => {
  const cfg = (over: Record<string, string>) => loadConfig({ ...process.env, LLM_PROVIDER: 'mock', ...over });

  it('tắt mặc định: /api/tts trả 501 để web dùng giọng trình duyệt', async () => {
    const { app } = createApp({ cfg: cfg({ TTS_PROVIDER: 'none' }) });
    await request(app).post('/api/tts').set(H).send({ text: 'Xin chào' }).expect(501);
  });

  it('google: gửi câu đã đổi số thành chữ, trả mp3, cache lần sau', async () => {
    const calls: { url: string; body: { input: { text: string }; voice: { languageCode: string } } }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ audioContent: Buffer.from('mp3').toString('base64') }), { status: 200 });
    }) as unknown as typeof fetch;
    const tts = buildTts(cfg({ TTS_PROVIDER: 'google', TTS_API_KEY: 'k' }), fake)!;
    const { app } = createApp({ cfg: cfg({}), tts });
    const res = await request(app).post('/api/tts').set(H).send({ text: 'Còn 1.760.000đ' }).expect(200);
    expect(res.headers['content-type']).toContain('audio/mpeg');
    expect(calls[0]!.body.voice.languageCode).toBe('vi-VN');
    expect(calls[0]!.body.input.text).toContain('1 triệu 760 nghìn đồng');
    await request(app).post('/api/tts').set(H).send({ text: 'Còn 1.760.000đ' }).expect(200);
    expect(calls).toHaveLength(1);
  });

  it('nhà cung cấp lỗi thì trả 502, không lộ chi tiết', async () => {
    const fake = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    const tts = buildTts(cfg({ TTS_PROVIDER: 'openai', OPENAI_API_KEY: 'k' }), fake)!;
    const { app } = createApp({ cfg: cfg({}), tts });
    const res = await request(app).post('/api/tts').set(H).send({ text: 'Xin chào' }).expect(502);
    expect(res.body.error.code).toBe('tts_failed');
  });
});

