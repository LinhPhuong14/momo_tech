import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { ScenarioExplainRequest } from '@app/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { answerSimQuestion, simQuestionKind } from '../src/llm/scenarioAnswer';
import { isSimQuestion } from '../src/services/scenarioParse';

/** QC 02/12 vòng 7: trợ lý Mô phỏng (G1 trả lời đúng câu hỏi, G2 lệnh "bỏ…/không… nữa", G6 trả góp). */

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

// Số giống lần chạy của QC: vượt 680.000đ, Ăn uống vượt 744.000đ, Mua sắm vượt 267.000đ, Di chuyển sát mức.
const req = (question: string, over: Partial<ScenarioExplainRequest> = {}): ScenarioExplainRequest => ({
  base: { projected: 5_780_000, endBalance: -680_000, overProb: 0.9 },
  scenario: { projected: 5_780_000, endBalance: -680_000, overProb: 0.9 },
  changes: [],
  detail: {
    spent_so_far: 3_750_000,
    days_left: 13,
    end: '2026-12-14',
    categories: [
      { label: 'Ăn uống', limit: 2_000_000, projected: 2_744_000, spent: 1_760_000 },
      { label: 'Mua sắm', limit: 1_000_000, projected: 1_267_000, spent: 900_000 },
      { label: 'Di chuyển', limit: 800_000, projected: 790_000, spent: 500_000 },
      { label: 'Giải trí', limit: 600_000, projected: 342_000, spent: 200_000 },
    ],
  },
  question,
  ...over,
});
const firstSentence = (t: string) => t.split(/(?<=\.)\s/)[0]!;

describe('G1: phân loại câu hỏi trên màn Mô phỏng', () => {
  const labels = ['Ăn uống', 'Mua sắm'];
  it.each([
    ['còn bao nhiêu ngày nữa hết tháng', 'days'],
    ['giải thích chi tiết', 'detail'],
    ['vậy bớt bao nhiêu thì đủ', 'cut'],
    ['vậy phải bớt mục nào', 'cut'],
    ['tại sao', 'why'],
    ['sao lại vượt', 'why'],
    ['mục nào vượt', 'which'],
    ['còn mục nào', 'which'],
    ['ăn uống còn bao nhiêu đến cuối tháng', 'category'],
    ['tháng này có vượt không', 'over'],
    ['cuối tháng mình còn bao nhiêu', 'left'],
    ['dự báo cuối tháng', 'overview'],
  ])('"%s" → %s', (q, kind) => expect(simQuestionKind(q, labels)).toBe(kind));
});

describe('G1: câu đầu trả lời thẳng câu hỏi', () => {
  it('có vượt không → "Có, vượt X"', () => {
    expect(firstSentence(answerSimQuestion(req('tháng này có vượt không'))!)).toBe('Có, cuối tháng vượt 680.000đ, chủ yếu ở Ăn uống.');
    expect(answerSimQuestion(req('có vượt không', { scenario: { projected: 5_000_000, endBalance: 100_000, overProb: 0.1 } }))).toBe('Không, cuối tháng bạn còn dư 100.000đ.');
  });
  it('còn bao nhiêu → "Không còn", không mở đầu bằng tổng chi', () => {
    expect(answerSimQuestion(req('cuối tháng mình còn bao nhiêu'))).toMatch(/^Không còn: theo nhịp chi hiện tại, cuối tháng bạn vượt 680\.000đ\./);
  });
  it('mục nào vượt → tên mục và số vượt, kèm mục sát mức', () => {
    expect(answerSimQuestion(req('mục nào vượt'))).toBe('Ăn uống (vượt 744.000đ) và Mua sắm (vượt 267.000đ). Di chuyển sát mức (790.000đ / 800.000đ).');
  });
  it('một mục → số của mục đó và mức mỗi ngày', () => {
    expect(answerSimQuestion(req('ăn uống còn bao nhiêu đến cuối tháng'))).toBe(
      'Ăn uống còn 240.000đ cho 13 ngày, tức 18.000đ mỗi ngày. Theo nhịp hiện tại cả tháng sẽ chi 2.744.000đ, vượt 744.000đ.',
    );
  });
  it('tại sao → mục kéo vượt, nhịp mỗi ngày so với phần còn lại mỗi ngày', () => {
    expect(firstSentence(answerSimQuestion(req('tại sao'))!)).toBe('Vì Ăn uống: 13 ngày tới theo nhịp hiện tại bạn chi 76.000đ mỗi ngày, trong khi Ăn uống chỉ còn 18.000đ mỗi ngày.');
  });
  it('bớt bao nhiêu thì đủ → một con số bằng đúng phần vượt cả tháng (G3), chia theo ngày', () => {
    const a = answerSimQuestion(req('vậy bớt bao nhiêu thì đủ'))!;
    expect(firstSentence(a)).toBe('Bớt thêm 680.000đ, tức 53.000đ mỗi ngày trong 13 ngày tới, thì vừa ngân sách.');
    expect(a).toContain('Ăn uống');
  });
  it('còn mấy ngày → "N ngày, hết dd/mm"', () => {
    expect(answerSimQuestion(req('còn bao nhiêu ngày nữa hết tháng'))).toBe('13 ngày, tháng này hết 14/12.');
  });
  it('dự báo → tối đa 2 câu, không có đoạn mẫu dài; "giải thích chi tiết" vẫn để đoạn dài', () => {
    const a = answerSimQuestion(req('dự báo cuối tháng'))!;
    expect(a).toBe('Cuối tháng bạn chi 5.780.000đ, vượt ngân sách 680.000đ. Vượt ở Ăn uống (vượt 744.000đ) và Mua sắm (vượt 267.000đ).');
    expect(answerSimQuestion(req('giải thích chi tiết'))).toBeNull();
  });
  it('chưa đặt ngân sách thì nói rõ, không bịa số vượt', () => {
    expect(answerSimQuestion(req('có vượt không', { scenario: { projected: 3_000_000, endBalance: null, overProb: null } }))).toMatch(/chưa đặt ngân sách/);
  });
  it('không có câu hỏi thì giữ lời nhận xét kịch bản như cũ', () => {
    expect(answerSimQuestion(req('', { question: undefined }))).toBeNull();
  });
});

describe('G2: lệnh tính thử có "bỏ", "không … nữa", "một nửa … thì"', () => {
  it.each(['nếu bỏ trà sữa thì cuối tháng còn bao nhiêu', 'bớt grab một nửa thì tiết kiệm được bao nhiêu', 'nếu không đi xem phim nữa thì sao', 'nếu mua giày 800k thì có vượt không'])(
    '"%s" là lệnh',
    (t) => expect(isSimQuestion(t)).toBe(false),
  );
  it.each(['vậy bớt bao nhiêu thì đủ', 'vậy phải bớt mục nào', 'còn mục nào vượt', 'tại sao', 'có nên bớt ăn uống không?', 'cuối tháng mình còn bao nhiêu'])(
    '"%s" vẫn là câu hỏi',
    (t) => expect(isSimQuestion(t)).toBe(true),
  );
});

describe('API /simulate (tài khoản demo1)', () => {
  async function setup() {
    const { app } = createApp({ cfg: loadConfig() });
    const token = (await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201)).body.token as string;
    const parse = async (text: string, target: 'current' | 'next' = 'current') => (await request(app).post('/api/simulate/parse').set(auth(token)).send({ text, target }).expect(200)).body;
    return { app, token, parse };
  }

  it('G2: "nếu bỏ trà sữa", "bớt grab một nửa", "không đi xem phim nữa" tạo kịch bản bớt đúng món', async () => {
    const { parse } = await setup();
    const a = await parse('nếu bỏ trà sữa thì cuối tháng còn bao nhiêu');
    expect(a.intent).toBe('scenario');
    expect(a.scenario.itemCuts[0]).toMatchObject({ label: 'Trà sữa', cut: 1 });
    const b = await parse('bớt grab một nửa thì tiết kiệm được bao nhiêu');
    expect(b.scenario.itemCuts[0]).toMatchObject({ label: 'Grab', key: 'transport', cut: 0.5 });
    const c = await parse('nếu không đi xem phim nữa thì sao');
    expect(c.scenario.itemCuts[0]).toMatchObject({ label: 'CGV', key: 'entertainment', cut: 1 });
  });

  it('G6: trả góp khi xem tháng này → trả lời kỳ trả từ tháng sau, không thành Hóa đơn tháng này', async () => {
    const { parse } = await setup();
    const r = await parse('nếu mua laptop 15 triệu trả góp 6 tháng');
    expect(r.intent).toBe('answer');
    expect(r.scenario).toEqual({});
    expect(r.answer).toMatch(/mỗi kỳ 2\.500\.000đ, kỳ đầu ngày \d\d\/\d\d \(tháng sau\), nên dự báo tháng này không đổi/);
    expect(r.answer).toMatch(/Tháng sau phần chi linh hoạt còn [\d.]+đ/);
  });

  it('G6: trả góp khi xem tháng sau → một khoản dự định đúng bằng kỳ đầu, vào ngày đầu tháng', async () => {
    const { parse } = await setup();
    const r = await parse('nếu mua laptop 15 triệu trả góp 6 tháng', 'next');
    expect(r.intent).toBe('scenario');
    expect(r.scenario.planned).toHaveLength(1);
    expect(r.scenario.planned[0]).toMatchObject({ amount: 2_500_000, category: 'shopping' });
    expect(r.understood[0]).toMatch(/^Kỳ trả góp Laptop 2\.500\.000đ ngày \d\d\/\d\d \(kỳ 1\/6\)$/);
  });

  it('G6: trả góp chưa nói số tháng thì hỏi số tháng', async () => {
    const { parse } = await setup();
    const r = await parse('mua laptop 15 triệu trả góp');
    expect(r.intent).toBe('answer');
    expect(r.answer).toMatch(/trong mấy tháng/);
  });

  it('G1: /simulate/explain nhận question và trả câu ngắn đúng ý', async () => {
    const { app, token } = await setup();
    const r = await request(app).post('/api/simulate/explain').set(auth(token)).send(req('tháng này có vượt không')).expect(200);
    expect(r.body).toEqual({ text: 'Có, cuối tháng vượt 680.000đ, chủ yếu ở Ăn uống.', source: 'template' });
    await request(app).post('/api/simulate/explain').set(auth(token)).send(req('x'.repeat(301))).expect(400);
  });
});

describe('G5: ngày đã sang tháng sau', () => {
  async function parse(text: string) {
    const { app } = createApp({ cfg: loadConfig() });
    const token = (await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201)).body.token as string;
    const go = async (t: string) => (await request(app).post('/api/simulate/parse').set(auth(token)).send({ text: t }).expect(200)).body;
    return { first: await go(text), go };
  }
  it('"mua tai nghe 2 triệu ngày 20" hỏi lại, hai lựa chọn đều ra đúng kết quả; không đổi ngày lặng lẽ', async () => {
    const { first, go } = await parse('mua tai nghe 2 triệu ngày 20');
    expect(first.intent).toBe('clarify');
    expect(first.question).toMatch(/^Ngày 20\/\d\d đã sang tháng sau \(tháng này hết \d\d\/\d\d\)\./);
    expect(first.options.map((o: { label: string }) => o.label)).toEqual([expect.stringMatching(/^Mua trước \d\d\/\d\d$/), 'Để tháng sau']);
    const before = await go(first.options[0].text);
    expect(before.intent).toBe('scenario');
    expect(before.scenario.planned[0].amount).toBe(2_000_000);
    const later = await go(first.options[1].text);
    expect(later.intent).toBe('answer');
    expect(later.answer).toMatch(/^Mua 2\.000\.000đ vào tháng sau \(từ \d\d\/\d\d\) thì dự báo tháng này không đổi\./);
  });
  it('ngày trong tháng, câu không có ngày, để dành hay đổi ngân sách "tháng sau" vẫn như cũ', async () => {
    const { go } = await parse('mua giày 800k');
    expect((await go('mua giày 800k')).scenario.planned[0]).toMatchObject({ amount: 800_000, category: 'shopping' });
    expect((await go('Mua giày 800k')).intent).toBe('scenario');
    expect((await go('để dành 1 triệu tháng sau')).scenario.savingsGoal).toBe(1_000_000);
    expect((await go('tăng ngân sách ăn uống 300k')).understood).toEqual(['Ngân sách Ăn uống +300.000đ']);
  });
});

describe('G7: "nếu mỗi ngày chỉ tiêu 100k"', () => {
  it('là mức chi mỗi ngày, không phải khoản mua 100k', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const token = (await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201)).body.token as string;
    const go = async (t: string) => (await request(app).post('/api/simulate/parse').set(auth(token)).send({ text: t }).expect(200)).body;
    expect(await go('nếu mỗi ngày chỉ tiêu 100k thì cuối tháng còn bao nhiêu')).toMatchObject({ intent: 'daily', daily: 100_000, scenario: {} });
    expect((await go('mỗi ngày nên chi bao nhiêu')).intent).toBe('question');
    expect((await go('mỗi ngày tiêu thêm 50k')).intent).not.toBe('daily');
  });
});

describe('G3, G4: lời nhận xét kịch bản', () => {
  const cats = [
    { label: 'Ăn uống', key: 'food', limit: 2_000_000, projected: 2_744_000 },
    { label: 'Mua sắm', key: 'shopping', limit: 1_000_000, projected: 1_267_000 },
    { label: 'Giải trí', key: 'entertainment', limit: 600_000, projected: 342_000 },
    { label: 'Khác', key: 'other', limit: 300_000, projected: 120_000 },
  ];
  it('G3, G11: một con số bằng đúng phần vượt cả tháng, theo ngày; không bảo bớt ở mục chỉ còn ngân sách chưa dùng', async () => {
    const { explainDraft } = await import('../src/llm/scenario');
    const o = { projected: 5_788_000, endBalance: -688_000, overProb: 0.9 };
    const d = explainDraft({ base: o, scenario: o, changes: [], categories: cats, days_left: 13 });
    expect(d).toContain('Để cả tháng không vượt, bạn cần chi ít hơn 688.000đ, tức 53.000đ mỗi ngày trong 13 ngày tới, chủ yếu ở Ăn uống.');
    expect(d).not.toMatch(/ở Giải trí|ở Khác|thiếu|khoảng/);
  });
  it('G4: chỉ tăng ngân sách thì không nói "giữ lại được", không nói "khoản vừa thêm"', async () => {
    const { explainDraft } = await import('../src/llm/scenario');
    const d = explainDraft({ base: { projected: 5_788_000, endBalance: -688_000, overProb: 0.9 }, scenario: { projected: 5_788_000, endBalance: -388_000, overProb: 0.8 }, changes: ['Ngân sách Ăn uống +300.000đ'], categories: cats });
    expect(d).toContain('Chi tiêu không đổi; ngân sách lớn hơn nên phần vượt ít hơn 300.000đ.');
    expect(d).not.toContain('giữ lại');
    expect(d).not.toContain('khoản vừa thêm');
  });
  it('G4: có khoản dự định thì phần còn lại gợi ý bớt chính khoản đó', async () => {
    const { explainDraft } = await import('../src/llm/scenario');
    const o = { projected: 7_788_000, endBalance: -2_688_000, overProb: 1 };
    const d = explainDraft({ base: o, scenario: o, changes: ['Mua sắm 2.000.000đ ngày 09/12'], categories: cats });
    expect(d).toContain('Để cả tháng không vượt, bạn cần chi ít hơn 2.688.000đ, hoặc bớt chính khoản vừa thêm.');
  });
});
