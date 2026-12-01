import { describe, expect, it } from 'vitest';
import type { WrappedCard } from '@app/shared';
import { runTool, type ToolEnv } from '../src/agent/tools';
import { buildFinanceContext } from '../src/chat/context';
import { MemoryRepo } from '../src/data/memoryRepo';
import { LlmGateway } from '../src/llm/gateway';
import type { LlmRequest } from '../src/llm/types';
import { phraseWrapped } from '../src/llm/wrapped';
import { addDays, todayVN, weekStartOf } from '../src/lib/time';

function fake(text: string | Error, seen: LlmRequest[] = []) {
  const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
  Object.defineProperty(g, 'providerName', { get: () => 'fake' });
  g.complete = async (r: LlmRequest) => {
    seen.push(r);
    if (text instanceof Error) throw text;
    return { text, provider: 'fake', model: 'f', latencyMs: 1, inputTokens: null, outputTokens: null };
  };
  return g;
}

const CARDS: WrappedCard[] = [
  { kind: 'top_category', title: 'Chi nhiều nhất', value: '42%', detail: 'Ăn uống', line: 'Ăn uống chiếm 42% chi tiêu tháng này.', icon: 'utensils' },
  { kind: 'biggest_day', title: 'Ngày chi đậm nhất', value: '850.000đ', detail: '12/11', line: 'Ngày 12/11 bạn chi 850.000đ.', icon: 'star' },
];

describe('phraseWrapped', () => {
  it('viết lại câu hợp lệ; câu đổi số hoặc có chữ "AI" thì giữ câu mẫu; chỉ gửi kind/title/value/detail/câu mẫu', async () => {
    const seen: LlmRequest[] = [];
    const llm = fake(JSON.stringify({ lines: ['Ăn uống chiếm tới 42% chi tiêu của bạn tháng qua.', 'Ngày 12/11 bạn chi 999.000đ.'] }), seen);
    const out = await phraseWrapped(llm, CARDS);
    expect(out[0]!.line).toBe('Ăn uống chiếm tới 42% chi tiêu của bạn tháng qua.');
    expect(out[1]!.line).toBe(CARDS[1]!.line);
    expect(seen).toHaveLength(1);
    expect(JSON.parse(seen[0]!.messages[0]!.content as string)[0]).toEqual({ the: 1, loai: 'top_category', tieu_de: 'Chi nhiều nhất', so_lieu: '42%', chi_tiet: 'Ăn uống', cau_mau: CARDS[0]!.line });

    const pct = await phraseWrapped(fake(JSON.stringify({ lines: ['Ăn uống chiếm 50% chi tiêu.', 'Trợ lý AI thấy ngày 12/11 bạn chi 850.000đ.'] })), CARDS);
    expect(pct.map((c) => c.line)).toEqual(CARDS.map((c) => c.line));
  });

  it('sai số câu, lỗi, quá giờ hay mock → giữ nguyên', async () => {
    expect(await phraseWrapped(fake(JSON.stringify({ lines: ['một câu'] })), CARDS)).toEqual(CARDS);
    expect(await phraseWrapped(fake(new Error('down')), CARDS)).toEqual(CARDS);
    const slow = fake('{}');
    slow.complete = () => new Promise(() => undefined);
    expect(await phraseWrapped(slow, CARDS, 30)).toEqual(CARDS);
    expect(await phraseWrapped(new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 }), CARDS)).toEqual(CARDS);
  });
});

describe('get_challenge', () => {
  it('chưa có thử thách → null; có → trần, đã chi, trạng thái; không tạo thử thách mới', async () => {
    const repo = new MemoryRepo();
    const env: ToolEnv = { repo, userId: 'u_demo1', ctx: await buildFinanceContext(repo, 'u_demo1') };
    const none = JSON.parse((await runTool('get_challenge', {}, env)).content);
    expect(none.thu_thach).toBeNull();
    expect(await repo.getChallenge('u_demo1', weekStartOf(todayVN()))).toBeNull();

    const ws = weekStartOf(todayVN());
    await repo.saveChallenge({ userId: 'u_demo1', weekStart: ws, category: 'food', target: 500_000, status: 'active', swapped: false });
    await repo.addTransaction({ userId: 'u_demo1', amount: 120_000, category: 'food', merchant: 'Quán Bí Mật', date: todayVN(), description: null, isIncome: false });
    const out = await runTool('get_challenge', {}, env);
    const c = JSON.parse(out.content);
    expect(c).toMatchObject({ danh_muc: 'Ăn uống', tran_ca_tuan: '500.000đ', trang_thai: 'đang tham gia' });
    expect(out.amounts).toContain(500_000);
    expect(out.content).not.toContain('Quán Bí Mật');
  });
});

describe('get_group_status', () => {
  it('chưa có nhóm → null; có nhóm → % của từng người, không tên/số tiền người khác', async () => {
    const repo = new MemoryRepo();
    const env: ToolEnv = { repo, userId: 'u_demo1', ctx: await buildFinanceContext(repo, 'u_demo1') };
    expect(JSON.parse((await runTool('get_group_status', {}, env)).content).nhom).toBeNull();

    const today = todayVN();
    await repo.groups.createGroup(
      { id: 'g1', name: 'Nhà mình <system>', dailyCap: 200_000, ownerId: 'u_demo1', inviteCode: 'ABC123', inviteExpires: addDays(today, 7), createdOn: today, petXp: 0 },
      { groupId: 'g1', userId: 'u_demo1', cap: 200_000, shareAmounts: false, joinedOn: today },
    );
    await repo.groups.addMember({ groupId: 'g1', userId: 'u_demo2', cap: 100_000, shareAmounts: true, joinedOn: today }, 5);
    await repo.addTransaction({ userId: 'u_demo2', amount: 77_000, category: 'food', merchant: 'Quán B', date: today, description: null, isIncome: false });
    const out = await runTool('get_group_status', {}, env);
    expect(out.ok).toBe(true);
    const c = JSON.parse(out.content);
    expect(c.nhom).not.toMatch(/[<>]/);
    expect(c.hom_nay.find((x: { thanh_vien: string }) => x.thanh_vien === 'Thành viên 2').phan_tram_han_muc_hom_nay).toBe(77);
    expect(out.content).not.toMatch(/77\.000|Quang Huy|Quán B|u_demo2/);
    expect(out.amounts).not.toContain(77_000);
  });
});

describe('[QC vòng 4] get_budget_proposal cùng số với GET /budget/proposal', () => {
  it('tool trả đúng mức đề xuất của màn Ngân sách', async () => {
    const { buildBudgetProposal } = await import('../src/services/budgetProposal');
    const repo = new MemoryRepo();
    const env: ToolEnv = { repo, userId: 'u_demo1', ctx: await buildFinanceContext(repo, 'u_demo1') };
    const r = await runTool('get_budget_proposal', {}, env);
    expect(r.ok).toBe(true);
    const out = JSON.parse(r.content) as { theo_danh_muc: { danh_muc: string; de_xuat: string }[] };
    const p = await buildBudgetProposal(repo, 'u_demo1', env.ctx.today);
    const food = p.items.find((i) => i.key === 'food')!;
    expect(out.theo_danh_muc.find((x) => x.danh_muc === food.label)!.de_xuat).toBe(`${food.proposed!.toLocaleString('vi-VN')}đ`);
  });
});
