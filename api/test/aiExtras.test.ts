import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CATEGORY_LABELS, DEFAULT_CATEGORY_KEYS, isFixedCost } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { reminderTemplate, writeReminder } from '../src/llm/remind';
import { explainDraft, explainScenario, parseScenarioLlm } from '../src/llm/scenario';
import { describeScenario, parseScenarioRules, sanitizeScenario, type ScenarioContext } from '../src/services/scenarioParse';
import { scripted } from './support/scriptedLlm';

const H = { 'x-demo-user': 'demo1' };
const ctx: ScenarioContext = {
  categories: DEFAULT_CATEGORY_KEYS.map((k) => ({ key: k, label: CATEGORY_LABELS[k], fixed: isFixedCost(k) })),
  today: '2026-12-02',
  first: '2026-12-03',
  end: '2026-12-31',
};

describe('kịch bản bằng lời: quy tắc dự phòng', () => {
  it('đọc nhiều ý trong một câu', () => {
    const s = parseScenarioRules('Bớt ăn uống 20%, cuối tuần nhẹ tay, mua tai nghe 2 triệu ngày 15 và để dành 1 triệu', ctx);
    expect(s.catScale).toEqual({ food: 0.8 });
    expect(s.weekendScale).toBe(0.7);
    expect(s.planned).toEqual([{ amount: 2_000_000, category: 'shopping', date: '2026-12-15' }]);
    expect(s.savingsGoal).toBe(1_000_000);
    expect(describeScenario(s, ctx)).toEqual(['Ăn uống −20%', 'Cuối tuần −30%', 'Mua sắm 2.000.000đ ngày 15/12', 'Để dành 1.000.000đ']);
  });

  it('nhịn chi, hạn mức, ngày theo thứ, khoản không rõ danh mục', () => {
    const s = parseScenarioRules('mỗi tuần nhịn chi 2 ngày; tăng hạn mức ăn uống 300k; đi xem phim 200k thứ 7; sinh nhật bạn 500k 20/12', ctx);
    expect(s.noSpendDays).toBe(2);
    expect(s.limitDelta).toEqual({ food: 300_000 });
    expect(s.planned![0]).toEqual({ amount: 200_000, category: 'entertainment', date: '2026-12-05' });
    expect(s.planned![1]).toMatchObject({ amount: 500_000, date: '2026-12-20' });
  });

  it('kẹp giá trị sai từ model: danh mục lạ, ngày ngoài kỳ, hệ số quá lớn', () => {
    const s = sanitizeScenario({ catScale: { food: 5, xyz: 0.5 }, planned: [{ amount: 100_400, category: 'food', date: '2027-03-01' }, { amount: 1, category: 'nope', date: '2026-12-10' }], noSpendDays: 9 }, ctx);
    expect(s.catScale).toEqual({ food: 2 });
    expect(s.planned).toEqual([{ amount: 100_000, category: 'food', date: '2026-12-31' }]);
    expect(s.noSpendDays).toBe(3);
  });

  it.each(['giảm ăn uống 36.5%', 'giảm ăn uống 36,5%', 'bớt ăn uống 36,5 phần trăm'])('phần trăm có thập phân giữ đủ số: %s', (t) => {
    const s = parseScenarioRules(t, ctx);
    expect(s).toEqual({ catScale: { food: 0.635 } });
    expect(describeScenario(s, ctx)).toEqual(['Ăn uống −36,5%']);
  });

  it('model trả 0,635 → không làm tròn thành 0,64 (36%)', () => {
    expect(sanitizeScenario({ catScale: { food: 0.635 }, weekendScale: 0.875 }, ctx)).toEqual({ catScale: { food: 0.635 }, weekendScale: 0.875 });
  });

  it('dấu chấm, dấu phẩy giữa hai chữ số không cắt câu: số tiền và phần trăm đọc đủ', () => {
    const s = parseScenarioRules('bớt mua sắm 12,5%, mua giày 1.200.000 ngày 10 và đi xem phim 1,2 triệu ngày 20', ctx);
    expect(s.catScale).toEqual({ shopping: 0.875 });
    expect(s.planned).toEqual([
      { amount: 1_200_000, category: 'shopping', date: '2026-12-10' },
      { amount: 1_200_000, category: 'entertainment', date: '2026-12-20' },
    ]);
  });

  it('giảm chi tiêu theo phần trăm không nêu mục: mọi mục trừ hóa đơn cố định', () => {
    const s = parseScenarioRules('giảm chi tiêu 20%', ctx);
    const flex = ctx.categories.filter((c) => !c.fixed).map((c) => c.key);
    expect(Object.keys(s.catScale ?? {}).sort()).toEqual([...flex].sort());
    expect(Object.values(s.catScale ?? {}).every((v) => v === 0.8)).toBe(true);
  });

  it('model trả JSON → dùng model; model lỗi → null (route dùng quy tắc)', async () => {
    const { llm, requests } = scripted([{ text: '{"catScale":{"food":0.7},"planned":[{"amount":3000000,"category":"entertainment","date":"2026-12-20"}]}' }, new Error('down')]);
    const s = await parseScenarioLlm(llm, 'đi Đà Lạt 3 triệu ngày 20, bớt ăn ngoài 30%, email a@b.com sdt 0912345678', ctx);
    expect(s).toEqual({ catScale: { food: 0.7 }, planned: [{ amount: 3_000_000, category: 'entertainment', date: '2026-12-20' }] });
    // Không gửi email và dãy số dài cho model.
    expect(JSON.stringify(requests[0]!.messages)).not.toContain('a@b.com');
    expect(JSON.stringify(requests[0]!.messages)).not.toContain('0912345678');
    expect(await parseScenarioLlm(llm, 'gì đó', ctx)).toBeNull();
  });
});

describe('Ví nhận xét kịch bản', () => {
  const req = {
    base: { projected: 4_800_000, endBalance: 300_000, overProb: 0.35 },
    scenario: { projected: 4_200_000, endBalance: 900_000, overProb: 0.08, goal: { target: 500_000, reachProb: 0.72, cutPerDay: 0 } },
    changes: ['Ăn uống −20%'],
  };
  it('câu mẫu ghép đúng số', () => {
    const d = explainDraft(req);
    expect(d).toContain('tới cuối tháng bạn sẽ tiêu tổng cộng 4.200.000đ');
    expect(d).toContain('Như vậy bạn vẫn còn dư 900.000đ so với ngân sách');
    expect(d).toContain('bạn giữ lại được thêm 600.000đ');
    // Không nói xác suất (Linh 02/12)
    expect(d).not.toMatch(/khả năng|%\s*$|8%|35%|72%/);
  });
  it('đang vượt mà kịch bản làm vượt thêm: nói tiêu quá bao nhiêu và nhiều hơn bao nhiêu', () => {
    const d = explainDraft({
      base: { projected: 7_300_000, endBalance: -2_200_000, overProb: 1 },
      scenario: { projected: 9_300_000, endBalance: -4_200_000, overProb: 1 },
      changes: ['Mua sắm 2.000.000đ ngày 20/12'],
    });
    expect(d).toContain('Như vậy bạn tiêu quá ngân sách 4.200.000đ');
    expect(d).toContain('So với tiêu như bây giờ, bạn tiêu nhiều hơn 2.000.000đ');
    expect(d).not.toContain('ít hơn');
  });
  it('model giữ đúng số → dùng; thêm số lạ hoặc phần trăm lạ → về câu mẫu', async () => {
    const ok = 'Bớt Ăn uống 20% thì cuối tháng bạn còn dư 900.000đ. Thử nấu ăn ở nhà vài bữa trưa nhé.';
    const { llm } = scripted([{ text: ok }, { text: 'Bạn còn 950.000đ cuối tháng.' }, { text: 'Bớt 40% thì còn dư 900.000đ, khả năng vượt chỉ 3%.' }]);
    expect(await explainScenario(llm, req)).toEqual({ text: ok, source: 'llm' });
    const r2 = await explainScenario(llm, { ...req, changes: ['Ăn uống −30%'] });
    expect(r2.source).toBe('template');
    const r3 = await explainScenario(llm, { ...req, changes: ['Ăn uống −40%'] });
    expect(r3.source).toBe('template');
  });
  it('phần trăm có thập phân trong câu model viết vẫn khớp kịch bản', async () => {
    const ok = 'Bớt Ăn uống 36,5% thì cuối tháng bạn còn dư 900.000đ. Thử nấu ăn ở nhà vài bữa trưa nhé.';
    const { llm } = scripted([{ text: ok }]);
    expect(await explainScenario(llm, { ...req, changes: ['Ăn uống −36,5%'] })).toEqual({ text: ok, source: 'llm' });
  });
});

describe('Ví nhận xét kịch bản: cách bù khi một mục vượt (Linh 02/12)', () => {
  const o = { projected: 6_560_000, endBalance: -260_000, overProb: 0.7 };
  const cats = [
    { label: 'Ăn uống', key: 'food', limit: 2_000_000, projected: 2_360_000 },
    { label: 'Giải trí', key: 'entertainment', limit: 500_000, projected: 300_000 },
    { label: 'Mua sắm', key: 'shopping', limit: 800_000, projected: 650_000 },
    { label: 'Hóa đơn', key: 'bills', limit: 1_200_000, projected: 1_150_000 },
  ];
  it('nói mục vượt và bớt ở đâu bao nhiêu, mục dư nhiều trước, không lấy từ hóa đơn', () => {
    const d = explainDraft({ base: { ...o, endBalance: 400_000 }, scenario: o, changes: ['Ăn uống +400.000đ'], categories: cats });
    expect(d).toContain('Ăn uống sẽ vượt 360.000đ.');
    // Cùng cơ sở với "vượt 260.000đ" (QC vòng 7, G3); đổi nhịp chi không phải "khoản vừa thêm" (G4)
    // Một con số bằng đúng phần vượt cả tháng, không lấy ngân sách chưa dùng của mục khác làm số "bớt" (QC vòng 7, G3, G11)
    expect(d).toContain('Để cả tháng không vượt, bạn cần chi ít hơn 260.000đ, chủ yếu ở Ăn uống.');
    expect(d).not.toContain('khoản vừa thêm');
    expect(d).not.toContain('Hóa đơn');
  });
  it('bù đủ thì không nói thiếu', () => {
    const d = explainDraft({ base: o, scenario: o, changes: ['Ăn uống +100.000đ'], categories: [{ ...cats[0]!, projected: 2_100_000 }, cats[1]!] });
    expect(d).toContain('Để cả tháng không vượt, bạn cần chi ít hơn 260.000đ, chủ yếu ở Ăn uống.');
    expect(d).not.toContain('thiếu');
  });
});

describe('lời nhắc nợ theo giọng', () => {
  const input = { tone: 'funny' as const, title: 'Trà sữa', items: '2 ly lục trà', days: 3, name: 'Nam', owed: 72_000, memo: 'CK7P2 NAM', account: 'Vietcombank 0123456789 (MINH ANH)' };
  it('mẫu câu điền đủ thông tin', () => {
    const t = reminderTemplate(input);
    expect(t).toContain('Nam');
    expect(t).toContain('72.000đ');
    expect(t).toContain('CK7P2 NAM');
    expect(t).toContain('0123456789');
  });
  it('model chỉ thấy chỗ trống; câu có chữ số hoặc thiếu chỗ trống bị loại', async () => {
    const good = '{TEN} ơi, {SO_TIEN} cho {MON}đang chờ bạn đó. Chuyển vào {TAI_KHOAN} ghi "{NOI_DUNG}" nha!';
    const { llm, requests } = scripted([{ text: good }, { text: '{TEN} ơi trả 72k nhé {SO_TIEN} {NOI_DUNG} {TAI_KHOAN}' }, { text: '{TEN} ơi trả tiền nha' }]);
    const r = await writeReminder(llm, input);
    expect(r.source).toBe('llm');
    expect(r.message).toContain('72.000đ');
    expect(r.message).toContain('"CK7P2 NAM"');
    const sent = JSON.stringify(requests[0]);
    expect(sent).not.toContain('Nam');
    expect(sent).not.toContain('0123456789');
    expect(sent).not.toContain('72');
    expect((await writeReminder(llm, { ...input, tone: 'polite' })).source).toBe('template');
    expect((await writeReminder(llm, { ...input, tone: 'friendly' })).source).toBe('template');
  });
});

describe('API', () => {
  it('/simulate/parse (mock → quy tắc), /simulate/explain, nhắc nợ, gợi ý nhãn có model', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
    const p = (await request(app).post('/api/simulate/parse').set(H).send({ text: 'bớt mua sắm 50%, để dành 500k', target: 'next' }).expect(200)).body;
    expect(p.source).toBe('rule');
    expect(p.scenario).toEqual({ catScale: { shopping: 0.5 }, savingsGoal: 500_000 });
    expect(p.understood).toEqual(['Mua sắm −50%', 'Để dành 500.000đ']);
    const e = (
      await request(app)
        .post('/api/simulate/explain')
        .set(H)
        .send({ base: { projected: 1_000_000, endBalance: 100_000, overProb: 0.4 }, scenario: { projected: 800_000, endBalance: 300_000, overProb: 0.1 }, changes: ['Mua sắm −50%'] })
        .expect(200)
    ).body;
    expect(e.source).toBe('template');
    expect(e.text).toContain('300.000đ');
  });

  it('gợi ý nhãn chuyển khoản: không có dấu hiệu mà có nội dung → hỏi model (bỏ tên người nhận)', async () => {
    const { llm, requests } = scripted([{ text: '{"category":"entertainment"}' }]);
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo(), llm });
    const r = (
      await request(app)
        .post('/api/transfers/suggest')
        .set(H)
        .send({ direction: 'out', counterparty: { name: 'PHAM VAN TU', bankCode: 'MB', account: '9988776655' }, amount: 300_000, note: 'hoc dan guitar PHAM VAN TU', at: '15:00' })
        .expect(200)
    ).body;
    expect(r.suggestion.label).toBe('entertainment');
    expect(r.suggestion.signals[0].kind).toBe('llm');
    expect(JSON.stringify(requests[0]!.messages)).not.toContain('PHAM VAN TU');
  });

  it('nhắc nợ: API trả câu mẫu khi chạy mock', async () => {
    const { app } = createApp({ cfg: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), repo: new MemoryRepo() });
    const s = (
      await request(app)
        .post('/api/splits')
        .set(H)
        .send({ title: 'Lẩu', total: 600_000, payee: { bankCode: 'VCB', account: '0123456789', name: 'MINH ANH' }, members: [{ name: 'Lan', amount: 200_000 }] })
        .expect(201)
    ).body;
    const r = (await request(app).post(`/api/splits/${s.id}/members/${s.members[0].id}/reminder`).set(H).send({ tone: 'polite' }).expect(200)).body;
    expect(r.source).toBe('template');
    expect(r.message).toContain('200.000đ');
    expect(r.message).toContain(`${s.code} LAN`);
  });
});
