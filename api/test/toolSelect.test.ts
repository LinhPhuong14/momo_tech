import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS, availableTools, toolSpecs } from '../src/agent/tools';
import { CORE_TOOLS, selectTools, TOOL_GROUPS } from '../src/agent/toolSelect';
import { buildFinanceContext } from '../src/chat/context';
import { handleChat } from '../src/chat/orchestrator';
import { SessionStore } from '../src/chat/session';
import { MemoryRepo } from '../src/data/memoryRepo';
import type { LlmMessage } from '../src/llm/types';
import { scripted } from './support/scriptedLlm';

const names = (msg: string, history: LlmMessage[] = []) => selectTools(msg, history, AGENT_TOOLS).tools.map((t) => t.name);

describe('selectTools: chỉ gửi các tool hợp với câu hỏi', () => {
  it('mọi tên tool trong nhóm đều là tool có thật', () => {
    const real = new Set(AGENT_TOOLS.map((t) => t.name));
    for (const t of CORE_TOOLS) expect(real.has(t), t).toBe(true);
    for (const g of TOOL_GROUPS) for (const t of g.tools) expect(real.has(t), `${g.id}: ${t}`).toBe(true);
  });

  it.each([
    ['Còn bao nhiêu tiền ăn uống?', 'get_category_status'],
    ['Ngân sách tháng này sao rồi', 'get_budget_overview'],
    ['Mỗi ngày còn tiêu được bao nhiêu?', 'get_safe_to_spend'],
    ['Tuần này mình đã chi bao nhiêu?', 'get_spending'],
    ['Thứ 7 này mình được tiêu bao nhiêu?', 'get_spending_plan'],
    ['Nếu tối nay ăn lẩu 390k thì sao?', 'simulate_spending'],
    ['Cuối tháng có vượt không?', 'forecast_month_end'],
    ['Giả sử ngân sách ăn uống là 3 triệu', 'simulate_budget_change'],
    ['So với tháng trước thì sao?', 'compare_with_last_month'],
    ['Dạo này mình tiêu tăng không?', 'get_spending_trend'],
    ['Vì sao ăn uống vượt?', 'frequency_vs_ticket'],
    ['Mình hay tiêu vào thứ mấy?', 'breakdown_by_weekday'],
    ['Tháng sau nên đặt ngân sách bao nhiêu?', 'get_budget_proposal'],
    ['Lấy tiền từ đâu bù cho ăn uống?', 'suggest_reallocation'],
    ['Lần chuyển hạn mức gần nhất là khi nào?', 'get_reallocation_history'],
    ['Cho ăn uống mức khác đi, tầm 2tr5', 'propose_budget_change'],
    ['Muốn để dành 2 triệu trong 3 tháng', 'plan_savings_goal'],
    ['Hôm nay ăn gì với 150k?', 'find_recommendations'],
    ['Mua tai nghe tầm 500k loại nào ổn?', 'search_catalog'],
    ['Streak của mình mấy ngày rồi?', 'get_streak_status'],
    ['Thử thách tuần này sao rồi?', 'get_challenge'],
    ['Thú nuôi của nhóm thế nào?', 'get_group_status'],
    ['5 giao dịch gần nhất của mình', 'list_recent_transactions'],
    ['nãy đổ xăng 80k với gửi xe 5k', 'propose_transactions'],
    ['sửa khoản cà phê hôm qua thành 40k', 'propose_transaction_edit'],
    ['Tỷ giá USD hôm nay bao nhiêu?', 'get_exchange_rate'],
    ['Giá xăng mới nhất là bao nhiêu?', 'web_search'],
    ['Viết cho mình bài thơ', 'decline_out_of_scope'],
  ])('%s → có %s', (msg, tool) => {
    expect(names(msg)).toContain(tool);
  });

  it('câu hỏi số dư đơn giản chỉ gửi nhóm chính, ít hơn hẳn cả bộ', () => {
    const s = selectTools('Còn bao nhiêu tiền ăn uống?', [], AGENT_TOOLS);
    expect(s.groups).toEqual([]);
    expect(s.tools.map((t) => t.name)).toEqual([...CORE_TOOLS].sort((a, b) => order(a) - order(b)));
    const chars = (ts: typeof AGENT_TOOLS) => JSON.stringify(toolSpecs(ts)).length;
    expect(chars(s.tools)).toBeLessThan(chars(AGENT_TOOLS) * 0.3);
  });

  it('lượt nối tiếp dùng lại nhóm của câu hỏi ngay trước', () => {
    const history: LlmMessage[] = [
      { role: 'user', content: 'Hôm nay ăn gì với 150k?' },
      { role: 'assistant', content: 'Bạn thử cơm tấm 45.000đ nhé.' },
    ];
    expect(names('rẻ hơn chút, tầm 80k thôi', history)).toContain('find_recommendations');
    const sim: LlmMessage[] = [{ role: 'user', content: 'Nếu tối nay ăn lẩu 390k thì sao?' }, { role: 'assistant', content: '…' }];
    expect(names('vậy giờ sao?', sim)).toContain('simulate_spending');
  });

  it('câu không nhận ra là câu tài chính và không khớp nhóm nào: gửi cả bộ', () => {
    for (const msg of ['làm vậy đi', 'ừ được', 'hmm']) {
      const s = selectTools(msg, [], AGENT_TOOLS);
      expect(s.groups, msg).toBeNull();
      expect(s.tools).toBe(AGENT_TOOLS);
    }
  });

  it('giữ đúng thứ tự của AGENT_TOOLS (cùng nhóm thì cùng khối mô tả, giữ được prompt cache)', () => {
    const picked = names('Tuần này mình đã chi bao nhiêu, so với tháng trước thì sao?');
    expect(picked).toEqual([...picked].sort((a, b) => order(a) - order(b)));
  });

  it('không gửi tool cần nguồn bên ngoài chưa bật, kể cả khi câu khớp nhóm', () => {
    const s = selectTools('Tỷ giá USD hôm nay bao nhiêu?', [], availableTools(undefined));
    expect(s.tools.map((t) => t.name)).not.toContain('get_exchange_rate');
  });

  it('bộ câu eval có expect_tools: bộ đã chọn luôn còn ít nhất một tool đúng', () => {
    const read = (f: string) =>
      readFileSync(new URL(`../eval/${f}`, import.meta.url), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
    const cases: { text: string; history: LlmMessage[]; expect: string[] }[] = [];
    for (const conv of read('multiturn.jsonl') as { turns: { text: string; expect_tools?: string[] }[] }[]) {
      const history: LlmMessage[] = [];
      for (const t of conv.turns) {
        if (t.expect_tools) cases.push({ text: t.text, history: [...history], expect: t.expect_tools });
        history.push({ role: 'user', content: t.text }, { role: 'assistant', content: '…' });
      }
    }
    for (const t of read('external.jsonl') as { text: string; expect_tools?: string[] }[]) {
      if (t.expect_tools) cases.push({ text: t.text, history: [], expect: t.expect_tools });
    }
    expect(cases.length).toBeGreaterThanOrEqual(15);
    for (const c of cases) expect(names(c.text, c.history).some((n) => c.expect.includes(n)), c.text).toBe(true);
  });
});

describe('agent nhận đúng bộ tool đã chọn', () => {
  async function ask(toolSubset: boolean) {
    const repo = new MemoryRepo();
    const ctx = await buildFinanceContext(repo, 'u_demo1');
    const food = ctx.categories.find((c) => c.key === 'food')!;
    const { llm, requests } = scripted([
      { calls: [{ name: 'get_category_status', arguments: { category: 'food' } }] },
      { text: `Ăn uống còn ${food.remaining!.toLocaleString('vi-VN')}đ.` },
    ]);
    const r = await handleChat({ repo, llm, sessions: new SessionStore(), agent: { deadlineMs: 2000, maxSteps: 4, toolSubset } }, 'u_demo1', 's', 'Còn bao nhiêu tiền ăn uống?');
    return { r, sent: requests[0]!.tools!.map((t) => t.name), system: requests[0]!.system ?? '' };
  }

  it('bật: chỉ gửi nhóm chính, prompt không nhắc tool không được gửi', async () => {
    const { r, sent, system } = await ask(true);
    expect(r.debug?.mode).toBe('agent');
    expect(r.debug?.toolSet).toBe('core');
    expect(sent).toContain('get_category_status');
    expect(sent).not.toContain('find_recommendations');
    expect(system).toContain('get_category_status');
    for (const absent of ['find_recommendations', 'simulate_spending', 'plan_savings_goal', 'get_streak_status', 'get_budget_proposal', 'suggest_reallocation']) {
      expect(system, absent).not.toContain(absent);
    }
  });

  it('tắt: gửi cả bộ như trước', async () => {
    const { r, sent, system } = await ask(false);
    expect(r.debug?.toolSet).toBe('all');
    expect(sent).toEqual(availableTools(undefined).map((t) => t.name));
    expect(system).toContain('find_recommendations');
  });
});

function order(name: string) {
  return AGENT_TOOLS.findIndex((t) => t.name === name);
}
