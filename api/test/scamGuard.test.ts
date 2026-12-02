import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { defaultBudgets, transferHistory } from '../src/data/seed';
import { MemoryRepo } from '../src/data/memoryRepo';
import type { BudgetRow, TransactionRow } from '../src/data/types';
import { checkAnswers, riskOf, scenarioFromText, type RiskInput } from '../src/services/scamGuard';

/** Lá chắn lừa đảo theo thói quen chi tiêu (ADR-026). */
const history: TransactionRow[] = transferHistory('2026-09-01', '2026-11-30').map((t, i) => ({ ...t, id: String(i), userId: 'u' }));
const budgets: BudgetRow[] = defaultBudgets();
const base: RiskInput = { amount: 15_000_000, counterpartyKey: 'NGUYEN VAN HUNG · MB Bank •••• 5678', time: '22:30', note: 'nop tien xac minh', history, budgets };
const risk = (over: Partial<RiskInput>) => riskOf({ ...base, ...over });

describe('riskOf: chấm điểm lệch thói quen', () => {
  it('15 triệu, tài khoản mới, 22:30, nội dung "xác minh": giữ lại, có đủ lý do kèm số', () => {
    const r = risk({});
    expect(r.level).toBe('hold');
    expect(r.reasons.map((x) => x.kind)).toEqual(['new_recipient', 'size', 'budget_share', 'late', 'note']);
    // khoản chuyển lớn nhất trong lịch sử là tiền phòng 2.500.000đ → gấp 6 lần
    expect(r.reasons.find((x) => x.kind === 'size')!.text).toMatch(/Gấp 6 lần .*2\.500\.000đ/);
    expect(r.reasons.find((x) => x.kind === 'budget_share')!.text).toMatch(/Lớn hơn cả tổng ngân sách/);
    expect(risk({ amount: 4_000_000, time: '15:00', note: '' }).reasons.find((x) => x.kind === 'budget_share')!.text).toMatch(/^Bằng \d+%/);
  });

  it('người nhận quen (đã từng chuyển) thì không hỏi, dù số lớn và giờ khuya', () => {
    expect(risk({ counterpartyKey: 'LE VAN HUNG · BIDV •••• 4567' }).level).toBe('none');
  });

  it('khoản nhỏ tới tài khoản mới: không hỏi', () => {
    expect(risk({ amount: 200_000, note: '' }).level).toBe('none');
    expect(risk({ amount: 200_000, note: '', time: '23:00' }).level).toBe('none');
  });

  it('khoản lớn giữa ngày, nội dung bình thường: chỉ hỏi, không bắt buộc', () => {
    expect(risk({ time: '15:00', note: 'tien hang' }).level).toBe('ask');
  });

  it('nội dung đáng ngờ dù số vừa phải (từ 1 triệu)', () => {
    expect(risk({ amount: 1_500_000, time: '10:00', note: 'phi ho so viec lam' }).level).toBe('ask');
    expect(risk({ amount: 900_000, time: '10:00', note: 'phi ho so' }).level).toBe('none');
  });

  it('chưa từng chuyển khoản: từ 5 triệu là khoản lớn đầu tiên', () => {
    const r = risk({ history: [], budgets: [], amount: 6_000_000, time: '10:00', note: '' });
    expect(r.level).toBe('ask');
    expect(r.reasons[1]!.text).toMatch(/đầu tiên/);
  });

  it('so trọn từ: "tiền điện thoại" không bị coi là cắt điện, "simple" không khớp "sim"', () => {
    expect(scenarioFromText('nạp tiền điện thoại cho mẹ')).toBeNull();
    expect(scenarioFromText('simple')).toBeNull();
  });
});

describe('checkAnswers: xếp câu trả lời vào kịch bản lừa', () => {
  const ok = { purpose: 'other' as const, guided: false, secret: false };

  it.each([
    ['Bên công an bảo nộp tiền để chứng minh trong sạch', 'police'],
    ['ben cong an bao nop tien', 'police'],
    ['nhân viên điện lực báo sắp cắt điện', 'account'],
    ['sàn đầu tư lợi nhuận 30% một tuần', 'investment'],
    ['làm nhiệm vụ chốt đơn nhận hoa hồng', 'job'],
    ['em gái bị tai nạn cần tiền gấp', 'family'],
    ['đặt cọc mua điện thoại cũ', 'shopping'],
  ])('%s → %s', async (text, scenario) => {
    const r = await checkAnswers({ ...ok, text }, 'NGUYEN VAN HUNG');
    expect(r).toMatchObject({ verdict: 'stop', scenario, source: 'rules', holdSeconds: 30 });
  });

  it('mục đích "cơ quan nhà nước yêu cầu" là đủ, không cần kể thêm', async () => {
    expect((await checkAnswers({ ...ok, purpose: 'authority' }, 'X')).scenario).toBe('police');
  });

  it('có người hướng dẫn hoặc dặn giữ kín: dừng lại dù không rõ kịch bản', async () => {
    const r = await checkAnswers({ ...ok, guided: true, secret: true }, 'X');
    expect(r.verdict).toBe('stop');
    expect(r.scenario).toBeNull();
    expect(r.why).toMatch(/đừng kể với ai/);
  });

  it('người thân nhờ, không ai hướng dẫn, không dặn giữ kín: cho qua', async () => {
    const r = await checkAnswers({ ...ok, purpose: 'family' }, 'X');
    expect(r).toMatchObject({ verdict: 'ok', holdSeconds: 0 });
  });

  it('người thân nhờ nhưng có người hướng dẫn qua điện thoại: nhắc gọi lại số đã lưu', async () => {
    const r = await checkAnswers({ ...ok, purpose: 'family', guided: true }, 'X');
    expect(r.scenario).toBe('family');
    expect(r.action).toMatch(/số bạn đã lưu/);
  });
});

describe('API: /transfers/suggest, /transfers/check, /transfers', () => {
  const H = { 'x-demo-user': 'demo1' };
  const mk = () => createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() }).app;
  const tx = { direction: 'out', counterparty: { name: 'NGUYEN VAN HUNG', bankCode: 'MB', account: '0912345678' }, amount: 15_000_000, note: 'nop tien xac minh', at: '22:30' };

  it('kịch bản demo: gợi ý báo hold, chuyển thẳng bị 409, hỏi xong thì chuyển được', async () => {
    const app = mk();
    const sug = (await request(app).post('/api/transfers/suggest').set(H).send(tx).expect(200)).body;
    expect(sug.risk.level).toBe('hold');
    const blocked = await request(app).post('/api/transfers').set(H).send({ ...tx, label: 'other' }).expect(409);
    expect(blocked.body.error.code).toBe('risk_check');
    const check = (
      await request(app)
        .post('/api/transfers/check')
        .set(H)
        .send({ ...tx, answers: { purpose: 'other', guided: true, secret: true, text: 'Bên công an bảo nộp tiền để chứng minh trong sạch.' } })
        .expect(200)
    ).body;
    expect(check).toMatchObject({ verdict: 'stop', scenario: 'police', holdSeconds: 30 });
    await request(app).post('/api/transfers').set(H).send({ ...tx, label: 'other', risk_checked: true }).expect(201);
  });

  it('khoản thường tới người quen: risk none', async () => {
    const r = (
      await request(mk())
        .post('/api/transfers/suggest')
        .set(H)
        .send({ direction: 'out', counterparty: { name: 'TRAN THI MAI', bankCode: 'VCB', account: '1903001234' }, amount: 45_000, at: '12:00' })
        .expect(200)
    ).body;
    expect(r.risk).toEqual({ level: 'none', score: 0, reasons: [] });
  });

  it('câu kể quá dài bị từ chối', async () => {
    await request(mk())
      .post('/api/transfers/check')
      .set(H)
      .send({ ...tx, answers: { purpose: 'other', guided: false, secret: false, text: 'x'.repeat(400) } })
      .expect(400);
  });
});
