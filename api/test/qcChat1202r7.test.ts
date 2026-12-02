import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { ScenarioExplainRequest } from '@app/shared';
import { createApp } from '../src/app';
import { isCapabilitiesAsk } from '../src/chat/capabilities';
import { detectSimFollowup } from '../src/chat/simReply';
import { loadConfig } from '../src/config';
import { answerSimQuestion } from '../src/llm/scenarioAnswer';
import { explainDraft } from '../src/llm/scenario';

/** QC 02/12 vòng 7 (chat qua simReply, C01–C10) và kiểm lại sau f501bd7 (G11, câu hỏi kèm thay đổi). */

async function session() {
  const { app } = createApp({ cfg: loadConfig() });
  const token = (await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201)).body.token as string;
  const sid = `r7-${Math.random()}`;
  return async (message: string) => (await request(app).post('/api/chat').set({ Authorization: `Bearer ${token}` }).send({ message, session_id: sid }).expect(200)).body;
}

describe('chat: câu đầu trả lời đúng loại câu hỏi về dự báo', () => {
  it('C05 "cuối tháng mình có vượt không" → "Có, … vượt X"', async () => {
    const chat = await session();
    expect((await chat('cuối tháng mình có vượt không')).reply).toMatch(/^Có, cuối tháng vượt [\d.]+đ, chủ yếu ở Ăn uống\.$/);
  });
  it('C06 "mục nào sẽ vượt" → các mục theo dự báo, không phải số dư hiện tại', async () => {
    const chat = await session();
    const r = (await chat('mục nào sẽ vượt')).reply;
    expect(r).toMatch(/^Ăn uống \(vượt [\d.]+đ\) và Mua sắm \(vượt [\d.]+đ\)\./);
    expect(r).not.toMatch(/Tháng này bạn còn/);
  });
  it('ngày hết kỳ là ngày cuối tháng ngân sách (14/12), không phải ngày đầu kỳ sau', async () => {
    const chat = await session();
    expect((await chat('bao giờ hết kỳ ngân sách này')).reply).toMatch(/^\d+ ngày, tháng này hết (\d\d)\/\d\d\.$/);
    expect((await chat('còn mấy ngày nữa hết tháng')).reply).toMatch(/^\d+ ngày, tháng này hết/);
  });
  it('C01 "dự báo cuối tháng": không mở đầu "Chưa đủ.", nói mốc đầu tháng, kết bằng việc cụ thể', async () => {
    const chat = await session();
    const r = (await chat('dự báo cuối tháng')).reply;
    expect(r).toMatch(/^Từ đầu tháng \(\d\d\/\d\d\) tới nay bạn đã chi [\d.]+đ; theo nhịp chi của bạn, tới hết \d\d\/\d\d bạn sẽ chi/);
    expect(r).toMatch(/Nên bớt ở Ăn uống trước: mục này sẽ vượt [\d.]+đ\.$/);
    expect(r).not.toMatch(/Bạn muốn thử|15\/08/);
  });
  it('C09 "nếu mỗi ngày tiêu 100k thì cuối tháng còn bao nhiêu" là mức chi mỗi ngày, không phải chi thêm 100k', async () => {
    const chat = await session();
    const r = (await chat('nếu mỗi ngày tiêu 100k thì cuối tháng còn bao nhiêu')).reply;
    expect(r).toMatch(/^(Còn|Vẫn vượt) [\d.]+đ: \d+ ngày × 100\.000đ = [\d.]+đ, cộng [\d.]+đ đã chi là [\d.]+đ/);
    expect(r).not.toContain('chi thêm');
  });
});

describe('chat: câu hỏi nối tiếp sau dự báo (G8, C07)', () => {
  it('"tại sao" → "còn mục nào" → "vậy bớt bao nhiêu thì đủ" đều trả lời theo dự báo', async () => {
    const chat = await session();
    await chat('dự báo cuối tháng');
    expect((await chat('tại sao')).reply).toMatch(/^Vì Ăn uống: \d+ ngày tới theo nhịp hiện tại bạn chi [\d.]+đ mỗi ngày/);
    const which = await chat('còn mục nào');
    expect(which.intent).not.toBe('out_of_scope');
    expect(which.reply).toMatch(/^Ăn uống \(vượt [\d.]+đ\)/);
    const cut = await chat('vậy bớt bao nhiêu thì đủ');
    expect(cut.intent).not.toBe('out_of_scope');
    expect(cut.reply).toMatch(/^Bớt thêm [\d.]+đ, tức [\d.]+đ mỗi ngày trong \d+ ngày tới, thì vừa ngân sách\./);
  });
  it('không có câu dự báo trước đó thì không bắt câu nối tiếp', () => {
    expect(detectSimFollowup('tại sao', [])).toBeNull();
    expect(detectSimFollowup('tại sao', [{ role: 'assistant', content: 'Đây là món dưới 51.000đ cho một bữa:' }])).toBeNull();
    const forecast = [{ role: 'assistant', content: 'Từ đầu tháng (15/11) tới nay bạn đã chi 3.750.000đ; theo nhịp chi của bạn, tới hết 14/12 bạn sẽ chi 5.727.000đ' }];
    expect(detectSimFollowup('tại sao', forecast)).toBe('forecast');
    expect(detectSimFollowup('ăn trưa 50k ăn gì', forecast)).toBeNull();
    expect(detectSimFollowup('ghi giúp mình trà sữa 45k', forecast)).toBeNull();
  });
});

describe('chat: "ví làm được những gì"', () => {
  it.each(['ví làm được những gì', 'Ví làm được gì?', 'bạn giúp được gì', 'app có những tính năng gì'])('"%s" được trả lời, không bị coi là ngoài phạm vi', async (q) => {
    const chat = await session();
    const r = await chat(q);
    expect(r.intent).not.toBe('out_of_scope');
    expect(r.reply).toMatch(/^Ví giúp bạn chi tiêu không quá tay: ghi khoản chi/);
  });
  it('câu khác không bị bắt nhầm', () => {
    for (const q of ['vì sao ăn uống vượt', 'Hướng dẫn sử dụng', 'ăn trưa gì giờ', 'tháng này còn bao nhiêu']) expect(isCapabilitiesAsk(q)).toBe(false);
  });
});

describe('Mô phỏng: câu hỏi kèm thay đổi trả lời đúng vế hỏi (S09, S16, S17, S18)', () => {
  const cats = [
    { label: 'Ăn uống', key: 'food', limit: 2_000_000, projected: 2_700_000 },
    { label: 'Mua sắm', key: 'shopping', limit: 1_000_000, projected: 1_260_000 },
    { label: 'Giải trí', key: 'entertainment', limit: 600_000, projected: 219_000 },
  ];
  const r = (question: string, changes: string[], base: number, after: number, end: number): ScenarioExplainRequest => ({
    base: { projected: base, endBalance: end + (after - base), overProb: null },
    scenario: { projected: after, endBalance: end, overProb: null },
    changes,
    categories: cats,
    question,
  });
  it('S09 "nếu bỏ trà sữa thì cuối tháng còn bao nhiêu" → "Vẫn không còn: … giữ lại X, … vẫn vượt Y"', () => {
    expect(answerSimQuestion(r('nếu bỏ trà sữa thì cuối tháng còn bao nhiêu', ['Bỏ Trà sữa'], 5_701_000, 5_687_000, -587_000))).toBe(
      'Vẫn không còn: với thay đổi này bạn giữ lại 14.000đ, cuối tháng vẫn vượt 587.000đ.',
    );
  });
  it('S16 "nếu mua giày 800k thì có vượt không" → "Có, …"', () => {
    expect(answerSimQuestion(r('nếu mua giày 800k thì có vượt không', ['Mua sắm 800.000đ ngày 09/12'], 5_700_000, 6_500_000, -1_400_000))).toBe(
      'Có, với thay đổi này bạn chi thêm 800.000đ, cuối tháng vẫn vượt 1.400.000đ, chủ yếu ở Ăn uống.',
    );
  });
  it('S17 "… thì mục nào vượt" → tên mục', () => {
    expect(answerSimQuestion(r('nếu mua giày 800k thì mục nào vượt', ['Mua sắm 800.000đ ngày 09/12'], 5_700_000, 6_500_000, -1_400_000))).toMatch(/^Ăn uống \(vượt 700\.000đ\) và Mua sắm \(vượt 260\.000đ\)\./);
  });
  it('S18 "bớt grab một nửa thì tiết kiệm được bao nhiêu" → "Giữ lại X …"', () => {
    expect(answerSimQuestion(r('bớt grab một nửa thì tiết kiệm được bao nhiêu', ['Bớt 50% Grab'], 5_700_000, 5_639_000, -539_000))).toBe('Giữ lại 61.000đ so với nhịp hiện tại; cuối tháng vẫn vượt 539.000đ.');
  });
  it('lệnh không kèm câu hỏi ("bớt ăn uống 20%") vẫn nhận lời nhận xét đầy đủ', () => {
    expect(answerSimQuestion(r('bớt ăn uống 20%', ['Ăn uống −20%'], 5_700_000, 5_160_000, -60_000))).toBeNull();
  });
});

describe('Mô phỏng: lời nhận xét kịch bản', () => {
  const o = { projected: 5_700_000, endBalance: -600_000, overProb: null };
  it('S13 để dành khó thì nói "Khó", và nói rõ là chi ít đi so với nhịp hiện tại', () => {
    const d = explainDraft({ base: o, scenario: { ...o, goal: { target: 500_000, reachProb: 0.02, cutPerDay: 88_000 } }, changes: ['Để dành 500.000đ'] });
    expect(d).toContain('Khó: muốn để dành 500.000đ, mỗi ngày bạn phải chi ít đi 88.000đ so với nhịp hiện tại.');
  });
  it('S20 kể đủ các thay đổi (5 mục), không chỉ 3', () => {
    const changes = ['Ăn uống −10%', 'Di chuyển −10%', 'Mua sắm −10%', 'Giải trí −10%', 'Khác −10%'];
    const d = explainDraft({ base: o, scenario: o, changes });
    for (const c of changes) expect(d).toContain(c);
  });
});

describe('Mô phỏng: "cuối tuần chi ít đi một nửa" (S11)', () => {
  it('đọc được thành cuối tuần −50%', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const token = (await request(app).post('/api/demo/clone').send({ account: 'demo1' }).expect(201)).body.token as string;
    const r = (await request(app).post('/api/simulate/parse').set({ Authorization: `Bearer ${token}` }).send({ text: 'cuối tuần chi ít đi một nửa' }).expect(200)).body;
    expect(r.scenario.weekendScale).toBe(0.5);
  });
});
