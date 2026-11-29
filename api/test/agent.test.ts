import { beforeEach, describe, expect, it } from 'vitest';
import { AgentFailure, runAgent, type AgentOptions } from '../src/agent/agent';
import { AGENT_TOOLS, runTool, toolSpecs, type ToolEnv } from '../src/agent/tools';
import { buildFinanceContext } from '../src/chat/context';
import { handleChat } from '../src/chat/orchestrator';
import { SessionStore } from '../src/chat/session';
import { MemoryRepo } from '../src/data/memoryRepo';
import { LlmGateway } from '../src/llm/gateway';
import { OUT_OF_SCOPE_REPLY } from '../src/llm/prompts';
import { toAnthropicMessages } from '../src/llm/providers/anthropic';
import { toOpenAIMessage } from '../src/llm/providers/openai';
import type { LlmRequest, LlmResult, LlmToolCall } from '../src/llm/types';
import { todayVN } from '../src/lib/time';

const USER = 'u_demo1';
const OPTS: AgentOptions = { deadlineMs: 2000, maxSteps: 4 };

type Turn = { text?: string; calls?: Omit<LlmToolCall, 'id'>[] } | Error | (() => Promise<never>);

/** Gateway giả theo kịch bản: mỗi lần complete() trả lượt kế tiếp; ghi lại request để kiểm. */
function scripted(turns: Turn[]) {
  const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
  const requests: LlmRequest[] = [];
  Object.defineProperty(g, 'providerName', { get: () => 'fake' });
  g.complete = async (req: LlmRequest): Promise<LlmResult> => {
    requests.push(structuredClone({ ...req, mock: undefined }) as unknown as LlmRequest);
    const t = turns.shift();
    if (!t) throw new Error('kịch bản hết lượt');
    if (t instanceof Error) throw t;
    if (typeof t === 'function') return t();
    const toolCalls = t.calls?.map((c, i) => ({ ...c, id: `call_${requests.length}_${i}` }));
    return { text: t.text ?? '', provider: 'fake', model: 's', latencyMs: 1, inputTokens: 1, outputTokens: 1, ...(toolCalls ? { toolCalls } : {}) };
  };
  return { llm: g, requests };
}

let repo: MemoryRepo;
let env: ToolEnv;
beforeEach(async () => {
  repo = new MemoryRepo();
  env = { repo, userId: USER, ctx: await buildFinanceContext(repo, USER) };
});

describe('agent tools', () => {
  it('spec hợp lệ: tên duy nhất, schema object, không lộ $schema', () => {
    const specs = toolSpecs();
    expect(new Set(specs.map((s) => s.name)).size).toBe(AGENT_TOOLS.length);
    for (const s of specs) {
      expect(s.parameters.type).toBe('object');
      expect(s.parameters).not.toHaveProperty('$schema');
    }
  });

  it('get_category_status nhận cả key lẫn tên không dấu, số khớp seed demo1', async () => {
    const a = await runTool('get_category_status', { category: 'food' }, env);
    const b = await runTool('get_category_status', { category: 'an uong' }, env);
    expect(a.content).toBe(b.content);
    expect(JSON.parse(a.content)).toMatchObject({ danh_muc: 'Ăn uống', ngan_sach: '2.000.000đ', da_chi: '1.760.000đ', con_lai: '240.000đ' });
    expect(a.amounts).toEqual(expect.arrayContaining([2_000_000, 1_760_000, 240_000]));
  });

  it('danh mục không tồn tại / tham số sai → lỗi trả cho model, không ném', async () => {
    const bad = await runTool('get_category_status', { category: 'du lịch' }, env);
    expect(bad.ok).toBe(false);
    expect(JSON.parse(bad.content).error).toContain('Danh mục hiện có');
    const invalid = await runTool('simulate_spending', { category: 'food', amount: -5 }, env);
    expect(invalid.ok).toBe(false);
    expect((await runTool('khong_co', {}, env)).ok).toBe(false);
  });

  it('simulate_spending: 240k còn lại, chi thêm 390k → vượt 150k (cảnh A)', async () => {
    const r = await runTool('simulate_spending', { category: 'food', amount: 390_000 }, env);
    expect(JSON.parse(r.content)).toMatchObject({ se_vuot: '150.000đ', da_chi_sau: '2.150.000đ' });
    expect(r.amounts).toContain(150_000);
  });

  it('list_recent_transactions không gửi merchant/mô tả cho model', async () => {
    const r = await runTool('list_recent_transactions', { limit: 10 }, env);
    expect(r.content).not.toContain('Cơm tấm');
    expect(r.content).not.toMatch(/merchant|mo_ta|description/);
    expect(JSON.parse(r.content).giao_dich.length).toBeGreaterThan(0);
  });

  it('suggest_reallocation: chưa vượt → không gợi ý; vượt → nguồn theo AC US-03', async () => {
    expect(JSON.parse((await runTool('suggest_reallocation', { category: 'food' }, env)).content).dang_vuot).toBe(false);
    await repo.addTransaction({ userId: USER, amount: 390_000, category: 'food', merchant: null, date: todayVN(), description: null, isIncome: false });
    const over = { ...env, ctx: await buildFinanceContext(repo, USER) };
    const r = JSON.parse((await runTool('suggest_reallocation', { category: 'food' }, over)).content);
    expect(r.vuot).toBe('150.000đ');
    expect(r.phuong_an.map((p: { tu: string }) => p.tu)).toEqual(['Giải trí', 'Mua sắm', 'Khác']);
  });

  it('get_reallocation_history có giờ VN', async () => {
    await repo.addReallocation({ userId: USER, month: env.ctx.month, fromCategory: 'entertainment', toCategory: 'food', amount: 150_000, appliedAt: '2026-11-27T13:05:00.000Z' });
    const r = JSON.parse((await runTool('get_reallocation_history', {}, env)).content);
    expect(r.lan_tai_phan_bo[0]).toEqual({ tu: 'Giải trí', sang: 'Ăn uống', so_tien: '150.000đ', luc: '20:05 27/11' });
  });
});

describe('runAgent', () => {
  it('gọi tool → diễn đạt đúng số → dùng câu của model', async () => {
    const { llm, requests } = scripted([
      { calls: [{ name: 'get_category_status', arguments: { category: 'food' } }] },
      { text: 'Ăn uống tháng này còn 240.000đ, đã chi 1.760.000đ.' },
    ]);
    const r = await runAgent(llm, env, 'Còn bao nhiêu tiền ăn uống?', [], OPTS);
    expect(r).toMatchObject({ intent: 'financial_query', cards: null, toolsUsed: ['get_category_status'], steps: 2 });
    expect(r.reply).toContain('240.000đ');
    // Lượt 2 phải mang kết quả tool về cho model
    const last = requests[1]!.messages.at(-1)!;
    expect(last).toMatchObject({ role: 'tool', name: 'get_category_status' });
    expect(requests[0]!.tools?.length).toBe(AGENT_TOOLS.length);
  });

  it('model bịa số → guard_blocked', async () => {
    const { llm } = scripted([
      { calls: [{ name: 'get_category_status', arguments: { category: 'food' } }] },
      { text: 'Ăn uống còn 999.000đ nhé.' },
    ]);
    await expect(runAgent(llm, env, 'còn bao nhiêu tiền ăn', [], OPTS)).rejects.toMatchObject({ reason: 'guard_blocked' });
  });

  it('tự xưng "AI" → bị chặn', async () => {
    const { llm } = scripted([{ calls: [{ name: 'get_budget_overview', arguments: {} }] }, { text: 'Là AI, tôi thấy bạn ổn.' }]);
    await expect(runAgent(llm, env, 'ngân sách sao rồi', [], OPTS)).rejects.toMatchObject({ reason: 'guard_blocked' });
  });

  it('find_recommendations kết thúc ngay bằng câu mẫu + card ≤ ngân sách, không gọi model lần 2', async () => {
    const { llm, requests } = scripted([{ calls: [{ name: 'find_recommendations', arguments: { kind: 'food', budget: 150_000 } }] }]);
    const r = await runAgent(llm, env, 'Hôm nay ăn gì với 150k?', [], OPTS);
    expect(requests).toHaveLength(1);
    expect(r.intent).toBe('recommendation_query');
    expect(r.cards!.length).toBeGreaterThanOrEqual(3);
    expect(r.cards!.every((c) => c.price_max <= 150_000)).toBe(true);
  });

  it('decline_out_of_scope → câu từ chối mẫu', async () => {
    const { llm } = scripted([{ calls: [{ name: 'decline_out_of_scope', arguments: {} }] }]);
    const r = await runAgent(llm, env, 'Thời tiết Hà Nội thế nào?', [], OPTS);
    expect(r).toMatchObject({ reply: OUT_OF_SCOPE_REPLY, intent: 'out_of_scope', cards: null });
  });

  it('tham số sai → model nhận lỗi và gọi lại đúng', async () => {
    const { llm, requests } = scripted([
      { calls: [{ name: 'simulate_spending', arguments: { category: 'food', amount: 'hai trăm' } }] },
      { calls: [{ name: 'simulate_spending', arguments: { category: 'food', amount: 200_000 } }] },
      { text: 'Nếu chi thêm 200.000đ, Ăn uống còn 40.000đ.' },
    ]);
    const r = await runAgent(llm, env, 'Nếu hôm nay tiêu 200k ăn uống thì còn bao nhiêu?', [], OPTS);
    expect(JSON.parse((requests[1]!.messages.at(-1) as { content: string }).content).error).toBeDefined();
    expect(r.reply).toContain('40.000đ');
  });

  it('trả lời câu tài chính mà không gọi tool → no_tool', async () => {
    const { llm } = scripted([{ text: 'Bạn chi tiêu khá ổn.' }]);
    await expect(runAgent(llm, env, 'Tôi có đang tiêu quá tay không?', [], OPTS)).rejects.toMatchObject({ reason: 'no_tool' });
  });

  it('chào hỏi không cần tool → out_of_scope nhưng vẫn trả câu của model', async () => {
    const { llm } = scripted([{ text: 'Chào bạn! Mình có thể giúp tra ngân sách.' }]);
    expect(await runAgent(llm, env, 'chào bạn', [], OPTS)).toMatchObject({ intent: 'out_of_scope', toolsUsed: [] });
  });

  it('LLM lỗi → llm_error; quá hạn → timeout; lặp tool mãi → max_steps', async () => {
    await expect(runAgent(scripted([new Error('boom')]).llm, env, 'ngân sách?', [], OPTS)).rejects.toMatchObject({ reason: 'llm_error' });

    const slow = scripted([() => new Promise<never>(() => {})]);
    await expect(runAgent(slow.llm, env, 'ngân sách?', [], { ...OPTS, deadlineMs: 50 })).rejects.toMatchObject({ reason: 'timeout' });

    const loop = scripted(Array.from({ length: 4 }, () => ({ calls: [{ name: 'get_budget_overview', arguments: {} }] })));
    await expect(runAgent(loop.llm, env, 'ngân sách?', [], OPTS)).rejects.toBeInstanceOf(AgentFailure);
  });
});

describe('handleChat với agent', () => {
  const agent = { deadlineMs: 2000, maxSteps: 4 };

  it('agent thành công → mode agent', async () => {
    const { llm } = scripted([{ calls: [{ name: 'get_budget_overview', arguments: {} }] }, { text: 'Tháng này bạn đã chi tiêu ổn định.' }]);
    const r = await handleChat({ repo, llm, sessions: new SessionStore(), agent }, USER, 's', 'ngân sách tháng này sao rồi');
    expect(r.debug).toMatchObject({ mode: 'agent', toolsUsed: ['get_budget_overview'] });
    expect(r.turn_count).toBe(1);
  });

  it('agent lỗi → pipeline offline, vẫn đúng số', async () => {
    const { llm } = scripted([new Error('vllm down')]);
    const r = await handleChat({ repo, llm, sessions: new SessionStore(), agent }, USER, 's', 'Còn bao nhiêu tiền ăn uống tháng này?');
    expect(r.debug).toMatchObject({ mode: 'agent_fallback', fallbackReason: 'llm_error' });
    expect(r.intent).toBe('financial_query');
    expect(r.reply).toContain('240.000đ');
  });

  it('quick reply không gọi LLM kể cả khi bật agent', async () => {
    const { llm, requests } = scripted([]);
    const r = await handleChat({ repo, llm, sessions: new SessionStore(), agent }, USER, 's', 'Gợi ý ăn gì hôm nay?');
    expect(requests).toHaveLength(0);
    expect(r.intent).toBe('recommendation_query');
  });
});

describe('provider message mapping', () => {
  const calls = [{ id: 't1', name: 'get_budget_overview', arguments: {} }, { id: 't2', name: 'get_category_status', arguments: { category: 'food' } }];
  const msgs = [
    { role: 'user' as const, content: 'hi' },
    { role: 'assistant' as const, content: '', toolCalls: calls },
    { role: 'tool' as const, toolCallId: 't1', name: 'get_budget_overview', content: '{}' },
    { role: 'tool' as const, toolCallId: 't2', name: 'get_category_status', content: '{}' },
  ];

  it('Anthropic: gom nhiều tool_result vào một user message', () => {
    const out = toAnthropicMessages(msgs);
    expect(out).toHaveLength(3);
    expect(out[1]).toMatchObject({ role: 'assistant', content: [{ type: 'tool_use', id: 't1' }, { type: 'tool_use', id: 't2' }] });
    expect(out[2]).toMatchObject({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1' }, { type: 'tool_result', tool_use_id: 't2' }] });
  });

  it('OpenAI: assistant tool_calls + message role tool', () => {
    const out = msgs.map(toOpenAIMessage);
    expect(out[1]).toMatchObject({ role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function' }, { id: 't2' }] });
    expect(out[2]).toEqual({ role: 'tool', tool_call_id: 't1', content: '{}' });
  });
});
