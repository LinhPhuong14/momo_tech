import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { CATEGORY_LABELS, DEFAULT_CATEGORY_KEYS, isFixedCost } from '@app/shared';
import { describeScenario, itemShareFrom, parseScenarioRules, sanitizeScenario, scenarioClarify, type ScenarioContext } from '../src/services/scenarioParse';
import { toneMatches } from '../src/llm/scenario';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';

const limits: Record<string, number> = { food: 3_000_000, transport: 800_000, shopping: 1_000_000, entertainment: 500_000, bills: 2_000_000, other: 300_000 };
const tx = (amount: number, category: string, description: string) => ({ amount, category, description, merchant: null, isIncome: false });
const history = [tx(50_000, 'food', 'Trà sữa'), tx(50_000, 'food', 'Trà sữa'), tx(100_000, 'food', 'Cơm trưa'), tx(200_000, 'food', 'Đi chợ'), tx(100_000, 'food', 'Cà phê')];
const ctx: ScenarioContext = {
  categories: DEFAULT_CATEGORY_KEYS.map((k) => ({ key: k, label: CATEGORY_LABELS[k], fixed: isFixedCost(k), limit: limits[k] ?? null })),
  today: '2026-12-02',
  first: '2026-12-03',
  end: '2026-12-31',
  itemShare: itemShareFrom(history),
};

describe('"giảm ngân sách X%": hỏi lại kèm hai lựa chọn', () => {
  it('nêu ngân sách của một mục kèm phần trăm thì hỏi lại', () => {
    const q = scenarioClarify('giảm ngân sách ăn uống 20%', ctx)!;
    expect(q.question).toBe('Bạn muốn giữ ngân sách và thử chi ít hơn 20% ở Ăn uống, hay giảm ngân sách Ăn uống 20%?');
    expect(q.options).toEqual([
      { label: 'Chi ít hơn 20% ở Ăn uống', text: 'bớt ăn uống 20%' },
      { label: 'Giảm ngân sách Ăn uống 20% (−600.000đ)', text: 'giảm ngân sách ăn uống 600.000đ' },
    ]);
    // Hai lựa chọn đọc ra đúng hai kịch bản khác nhau
    expect(sanitizeScenario(parseScenarioRules(q.options[0]!.text, ctx), ctx)).toEqual({ catScale: { food: 0.8 } });
    expect(sanitizeScenario(parseScenarioRules(q.options[1]!.text, ctx), ctx)).toEqual({ limitDelta: { food: -600_000 } });
  });

  it('tăng không hỏi lại: "tăng ngân sách ăn uống 10%" là lệnh đổi hạn mức', () => {
    expect(scenarioClarify('tăng ngân sách giải trí 10%', ctx)).toBeNull();
    expect(scenarioClarify('tăng ngân sách ăn uống thêm 10%', ctx)).toBeNull();
  });

  it('không hỏi khi câu đã rõ: có số tiền, nói "hạn mức", không nêu mục, không có phần trăm', () => {
    for (const t of ['giảm ngân sách ăn uống 200k', 'giảm hạn mức ăn uống 20%', 'giảm ngân sách 20%', 'bớt ăn uống 20%', 'giảm ngân sách ăn uống']) {
      expect(scenarioClarify(t, ctx), t).toBeNull();
    }
  });

  it('"giảm hạn mức X%" tính theo hạn mức đang có; "giảm ngân sách 20%" không nêu mục là chi ít đi', () => {
    expect(parseScenarioRules('giảm hạn mức mua sắm 25%', ctx)).toEqual({ limitDelta: { shopping: -250_000 } });
    const s = parseScenarioRules('giảm ngân sách 20%', ctx);
    expect(Object.values(s.catScale ?? {}).every((v) => v === 0.8)).toBe(true);
    expect(s.catScale?.bills).toBeUndefined();
  });

  it('hạ hạn mức không quá hạn mức đang có', () => {
    expect(sanitizeScenario({ limitDelta: { entertainment: -600_000 } }, ctx)).toEqual({ limitDelta: { entertainment: -500_000 } });
  });
});

describe('kịch bản P1 (QC 02/12)', () => {
  it('"bỏ trà sữa" chỉ bớt phần trà sữa trong Ăn uống, theo lịch sử', () => {
    const s = sanitizeScenario(parseScenarioRules('bỏ trà sữa', ctx), ctx);
    // trà sữa 100k / ăn uống 500k = 20%
    expect(s.catScale).toEqual({ food: 0.8 });
    expect(describeScenario(s, ctx)).toEqual(['Bỏ Trà sữa (20% tiền Ăn uống): Ăn uống −20%']);
  });

  it('"bớt trà sữa 50%" và nhiều món cùng mục', () => {
    expect(parseScenarioRules('bớt trà sữa 50%', ctx).catScale).toEqual({ food: 0.9 });
    expect(parseScenarioRules('bỏ trà sữa và cà phê', ctx).catScale).toEqual({ food: 0.6 });
  });

  it('món không có trong lịch sử không cắt cả mục', () => {
    expect(parseScenarioRules('bỏ bánh tráng', ctx)).toEqual({});
  });

  it('"tăng mua sắm 500k và giảm giải trí một nửa" giữ cả hai vế', () => {
    const s = sanitizeScenario(parseScenarioRules('tăng mua sắm 500k và giảm giải trí một nửa', ctx), ctx);
    expect(s.catScale).toEqual({ entertainment: 0.5 });
    expect(s.planned?.[0]).toMatchObject({ amount: 500_000, category: 'shopping' });
    expect(s.limitDelta).toBeUndefined();
  });

  it('câu nhận xét của model phải đúng giọng: còn vượt thì không khen', () => {
    expect(toneMatches('Kết quả thật khả quan với việc dư thêm', -250_000)).toBe(false);
    expect(toneMatches('Vẫn vượt 250.000đ, bớt Ăn uống 250.000đ là đủ.', -250_000)).toBe(true);
    expect(toneMatches('Cuối tháng còn dư 300.000đ.', 300_000)).toBe(true);
    expect(toneMatches('Bạn sẽ vượt quá ngân sách.', 300_000)).toBe(false);
  });
});

describe('/simulate/parse hỏi lại', () => {
  it('trả intent clarify kèm câu hỏi và lựa chọn', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const r = (await request(app).post('/api/simulate/parse').set({ 'x-demo-user': 'demo1' }).send({ text: 'giảm ngân sách ăn uống 20%' }).expect(200)).body;
    expect(r).toMatchObject({ intent: 'clarify', scenario: {}, understood: [] });
    expect(r.question).toContain('hay giảm ngân sách Ăn uống 20%');
    expect(r.options).toHaveLength(2);
  });
});

describe('chat: "giảm ngân sách X%" và "nếu bỏ trà sữa"', () => {
  it('hỏi lại kèm hai nút; câu "nếu bỏ món" tính thử đúng phần món đó', async () => {
    const { app } = createApp({ cfg: loadConfig(), repo: new MemoryRepo() });
    const login = await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201);
    const H = { Authorization: `Bearer ${login.body.token}` };
    const chat = (m: string) => request(app).post('/api/chat').set(H).send({ message: m, session_id: `x${Math.random()}` }).expect(200).then((r) => r.body);

    const a = await chat('giảm ngân sách ăn uống 20%');
    expect(a.reply).toMatch(/^Bạn muốn giữ ngân sách và thử chi ít hơn 20% ở Ăn uống, hay giảm ngân sách Ăn uống 20%\?/);
    expect(a.suggestions).toHaveLength(2);
    expect(a.suggestions[0]).toBe('Nếu bớt ăn uống 20% thì sao');
    expect(a.suggestions[1]).toMatch(/^Giảm ngân sách ăn uống [\d.]+đ$/);
    expect(a.budget_change ?? null).toBeNull();

    // Câu "nếu … thì sao" vẫn trả lời theo nghĩa hạ hạn mức trước, kèm nút thử nghĩa tiêu ít đi
    const h = await chat('nếu giảm ngân sách ăn uống 20% thì sao');
    expect(h.reply).toMatch(/^Nếu giảm ngân sách Ăn uống 20%, tức/);
    expect(h.reply).toContain('Nếu ý bạn là giữ ngân sách và tự tiêu ít đi 20% ở Ăn uống');
    expect(h.suggestions).toEqual(['Nếu bớt ăn uống 20% thì sao']);

    // Bấm nút 1: tính thử chi ít đi, không hỏi lại nữa
    const s = await chat(a.suggestions[0]);
    expect(s.reply).toContain('bớt Ăn uống 20%');

    // Câu có số tiền thì vẫn soạn thẻ đổi ngân sách như cũ
    const m = await chat('giảm ngân sách ăn uống 200k');
    expect(m.reply).not.toContain('hay giảm ngân sách');

    const t = await chat('nếu bỏ trà sữa thì cuối tháng còn bao nhiêu');
    expect(t.reply).toMatch(/bỏ trà sữa \([\d,]+% tiền /);
    expect(t.reply).not.toMatch(/không chi (Ăn uống|Giải trí)/);
  });
});
