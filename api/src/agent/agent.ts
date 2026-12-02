import type { BudgetChangeProposal, ChatIntent, MemoryChangeProposal, RecommendationCard, TxChangeProposal } from '@app/shared';
import type { FinanceContext } from '../chat/context';
import { MAX_WORDS } from '../llm/answer';
import { addressFromHistory, addressOf } from '../chat/everyday';
import type { LlmGateway } from '../llm/gateway';
import { classifyHeuristic } from '../llm/intent';
import { checkNumbers } from '../llm/numberGuard';
import { agentSystem } from '../llm/prompts';
import type { LlmMessage } from '../llm/types';
import { extractMoneyAmounts, parseMoney } from '../lib/money';
import { normalizeVN, truncateWords } from '../lib/text';
import { detectInjection, MAX_HISTORY_CHARS, neutralize, outputViolation, safeLabel, safeNote } from './policy';
import { availableTools, runTool, toolSpecs, type AgentTool, type ToolEnv, type ToolKind } from './tools';
import { GuardedStreamer, toolCaption, type AgentEvent } from './stream';

export interface AgentOptions {
  /** Tổng thời gian cho cả vòng lặp, gồm cả thời gian chạy tool (ms). */
  deadlineMs: number;
  maxSteps: number;
  appName?: string;
  tools?: AgentTool<any>[];
  now?: () => number;
  /** Có thì stream: caption khi gọi tool, câu trả lời theo từng câu đã kiểm (SSE ở /api/chat/stream). */
  onEvent?: (e: AgentEvent) => void;
}

/** Số tool call tối đa model được gọi trong một lượt / cả vòng lặp. Phần vượt nhận lỗi, không chạy. */
export const MAX_CALLS_PER_STEP = 3;
export const MAX_CALLS_TOTAL = 6;

export interface AgentOutcome {
  reply: string;
  cards: RecommendationCard[] | null;
  intent: Exclude<ChatIntent, 'limit_reached'>;
  toolsUsed: string[];
  steps: number;
  /** Đề xuất đổi hạn mức (propose_budget_change): chưa ghi, chờ người dùng xác nhận. */
  budgetChange?: BudgetChangeProposal | null;
  /** Thẻ ghi / sửa / xoá khoản chi (propose_transactions, propose_transaction_edit): chưa ghi, chờ người dùng bấm. */
  txChange?: TxChangeProposal | null;
  /** Thẻ ghi nhớ (remember_note): chưa lưu, chờ người dùng bấm. */
  memoryChange?: MemoryChangeProposal | null;
}

export type AgentFailureReason =
  | 'injection'
  | 'timeout'
  | 'llm_error'
  | 'tool_error'
  | 'guard_blocked'
  | 'no_tool'
  | 'max_steps'
  | 'empty';

/** Agent không ra được câu trả lời an toàn; orchestrator chuyển sang pipeline tất định. */
export class AgentFailure extends Error {
  constructor(
    readonly reason: AgentFailureReason,
    readonly toolsUsed: string[] = [],
    readonly detail?: unknown,
  ) {
    super(`agent failed: ${reason}`);
  }
}

/** Bản context đưa cho model: nhãn danh mục do người dùng đặt được làm sạch (chặn chèn chỉ dẫn qua tên danh mục). */
function sanitizeContext(ctx: FinanceContext): FinanceContext {
  return {
    ...ctx,
    categories: ctx.categories.map((c) => ({ ...c, label: safeLabel(c.label) })),
    top: ctx.top ? { ...ctx.top, label: safeLabel(ctx.top.label) } : null,
  };
}

function sanitizeHistory(history: LlmMessage[]): LlmMessage[] {
  return history.slice(-6).flatMap((m): LlmMessage[] =>
    m.role === 'user' || m.role === 'assistant' ? [{ role: m.role, content: neutralize(m.content).slice(0, MAX_HISTORY_CHARS) }] : [],
  );
}

/**
 * Vòng lặp tool-use:
 *   model chọn tool → code chạy tool (số do code tính) → kết quả trả lại model → … → model diễn đạt.
 * Ràng buộc:
 * - Câu có dấu hiệu prompt injection không tới model (lui về pipeline tất định).
 * - Tối đa MAX_CALLS_PER_STEP tool/lượt, MAX_CALLS_TOTAL tool/vòng; deadline tính cả thời gian chạy tool.
 * - Tool có `final` (gợi ý, từ chối) kết thúc ngay bằng câu tất định.
 * - Câu cuối của model phải qua number guard (chỉ số tool trả về) và outputViolation (link, SĐT, lộ prompt, nhận đã ghi…);
 *   không qua thì model được sửa 1 lần, vẫn không qua thì lui về pipeline.
 * - Mọi lỗi/timeout/chặn → AgentFailure để orchestrator lui về pipeline.
 */
export async function runAgent(
  llm: LlmGateway,
  rawEnv: ToolEnv,
  rawMessage: string,
  history: LlmMessage[],
  opts: AgentOptions,
): Promise<AgentOutcome> {
  const injection = detectInjection(rawMessage);
  if (injection) throw new AgentFailure('injection', [], injection);

  const now = opts.now ?? Date.now;
  const deadline = now() + opts.deadlineMs;
  const tools = opts.tools ?? availableTools(rawEnv.ext);
  const toolNames = tools.map((t) => t.name);
  const specs = toolSpecs(tools);
  const env: ToolEnv = { ...rawEnv, ctx: sanitizeContext(rawEnv.ctx), userMessage: rawEnv.userMessage ?? rawMessage };
  const message = neutralize(rawMessage);
  const notes = (rawEnv.notes ?? []).flatMap((n) => safeNote(n) ?? []);
  const system = agentSystem(
    safeLabel(opts.appName ?? 'trợ lý ngân sách'),
    env.ctx.today,
    env.ctx.daysLeft,
    env.ctx.categories.map((c) => c.label),
    {
      fx: tools.some((t) => t.name === 'get_exchange_rate'),
      search: tools.some((t) => t.name === 'web_search'),
      tools: toolNames,
      notes,
      // Xưng hô theo người dùng từ câu đầu (QC bắt bẻ AG-015): câu agent phát trực tiếp nên không sửa sau được
      address: addressOf(rawMessage) ?? addressFromHistory(history),
    },
  );

  const userAmount = parseMoney(message);
  // Số người dùng tự nói: trong câu này, hoặc trong điều họ nhờ Ví nhớ ("để dành 5 triệu cho Tết")
  const allowed: number[] = [...(userAmount ? [userAmount] : []), ...notes.flatMap((n) => extractMoneyAmounts(n))];
  /** Số và tên nguồn từ dữ liệu bên ngoài (tỷ giá, web): nói số này thì phải nêu nguồn. */
  const external = { amounts: [] as number[], sources: new Set<string>() };
  const kinds = new Set<ToolKind>();
  const toolsUsed: string[] = [];
  let callsLeft = MAX_CALLS_TOTAL;
  let retried = false;
  // Câu cần dữ liệu → lượt đầu buộc gọi tool; model nhỏ hay trả lời luôn mà không tra dữ liệu.
  // Chào hỏi/cảm ơn để 'auto' cho model đáp tự nhiên. Có tool decline/how_to nên câu nào cũng có tool phù hợp.
  const needsData = needsLookup(message, history);
  let mustCallTool = needsData;
  const messages: LlmMessage[] = [...sanitizeHistory(history), { role: 'user', content: message }];

  const emit = opts.onEvent;
  emit?.({ type: 'status', text: 'Ví đang đọc câu hỏi…' });
  emit?.({ type: 'status', text: needsData ? 'Đang chọn số liệu cần tra…' : 'Đang nghĩ cách trả lời…' });

  for (let step = 1; step <= opts.maxSteps; step++) {
    if (deadline - now() <= 0) throw new AgentFailure('timeout', toolsUsed);
    if (step > 1 && kinds.size > 0) emit?.({ type: 'status', text: 'Đang soạn câu trả lời…' });

    // Stream câu trả lời khi đã có số liệu từ tool (hoặc câu không cần dữ liệu); số bên ngoài cần nêu nguồn nên chờ duyệt đủ câu.
    const streamer = emit
      ? new GuardedStreamer(() => allowed, toolNames, (text) => emit({ type: 'delta', text }), (kinds.size > 0 || !needsData) && external.amounts.length === 0)
      : null;
    let res;
    try {
      const req: Parameters<LlmGateway['complete']>[0] = {
        tag: 'agent',
        tier: 'smart',
        system,
        messages,
        tools: specs,
        toolChoice: mustCallTool ? 'required' : 'auto',
        maxTokens: 400,
        temperature: 0.2,
        mock: () => '',
      };
      res = await withTimeout(streamer ? llm.stream(req, (d) => streamer.push(d)) : llm.complete(req), deadline - now());
      streamer?.end();
    } catch (err) {
      if (streamer?.emitted) emit?.({ type: 'reset' });
      throw new AgentFailure(err instanceof TimeoutError ? 'timeout' : 'llm_error', toolsUsed, err);
    }

    if (res.toolCalls?.length) {
      if (streamer?.emitted) emit?.({ type: 'reset' });
      mustCallTool = false;
      messages.push({ role: 'assistant', content: res.text, toolCalls: res.toolCalls });
      const budget = Math.min(MAX_CALLS_PER_STEP, callsLeft);
      const runnable = res.toolCalls.slice(0, budget);
      callsLeft -= runnable.length;
      for (const c of runnable) {
        const cap = toolCaption(c.name, c.arguments, env);
        if (cap) emit?.({ type: 'status', text: cap });
      }
      // Tool chỉ đọc nên chạy song song; deadline tính cả thời gian này.
      let outcomes;
      try {
        outcomes = await withTimeout(Promise.all(runnable.map((c) => runTool(c.name, c.arguments, env, tools))), deadline - now());
      } catch (err) {
        throw new AgentFailure(err instanceof TimeoutError ? 'timeout' : 'tool_error', toolsUsed, err);
      }
      for (const [i, call] of res.toolCalls.entries()) {
        const out = outcomes[i];
        // Mọi tool_use đều cần tool_result (Anthropic), kể cả call bị cắt.
        if (!out) {
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: JSON.stringify({ error: 'Quá số tool cho phép trong lượt này, không chạy.' }) });
          continue;
        }
        toolsUsed.push(call.name);
        if (out.ok && out.kind) kinds.add(out.kind);
        allowed.push(...out.amounts);
        if (out.ok && out.external) {
          allowed.push(...out.external.amounts);
          external.amounts.push(...out.external.amounts);
          out.external.sources.forEach((src) => external.sources.add(src));
        }
        if (out.final) {
          return {
            reply: out.final.reply,
            cards: out.final.cards,
            intent: out.final.intent as AgentOutcome['intent'],
            toolsUsed,
            steps: step,
            budgetChange: out.final.budgetChange ?? null,
            txChange: out.final.txChange ?? null,
            memoryChange: out.final.memoryChange ?? null,
          };
        }
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: out.content });
      }
      continue;
    }

    const reply = truncateWords(res.text.replace(/[*#`]/g, '').trim(), MAX_WORDS);
    if (!reply) throw new AgentFailure('empty', toolsUsed);
    if (!streamer?.emitted) emit?.({ type: 'status', text: 'Đang kiểm tra lại các con số…' });
    const problem = reviewReply(reply, needsData, kinds, allowed, toolNames, external);
    if (problem && streamer?.emitted) emit?.({ type: 'reset' });
    if (problem) {
      // Cho model sửa đúng 1 lần (nếu còn lượt và còn thời gian), sau đó lui về pipeline.
      if (!retried && step < opts.maxSteps) {
        retried = true;
        emit?.({ type: 'status', text: 'Đang sửa lại cho khớp số liệu…' });
        mustCallTool = problem.reason === 'no_tool';
        messages.push({ role: 'assistant', content: reply }, { role: 'user', content: problem.nudge });
        continue;
      }
      throw new AgentFailure(problem.reason, toolsUsed, problem.detail);
    }
    return {
      reply,
      cards: null,
      intent: kinds.has('finance') || kinds.has('external') ? 'financial_query' : 'out_of_scope',
      toolsUsed,
      steps: step,
    };
  }
  throw new AgentFailure('max_steps', toolsUsed);
}

interface ReplyProblem {
  reason: 'no_tool' | 'guard_blocked';
  detail?: unknown;
  /** Tin nhắn gửi lại model để nó sửa (không chứa số hay nội dung prompt). */
  nudge: string;
}

const NUDGE_PREFIX = '[Kiểm tra tự động] Câu trả lời vừa rồi chưa gửi cho người dùng vì';

const SMALL_TALK = /^(cam on|thank|thanks|ok|oke|okay|chao|xin chao|hi|hello|bye|tam biet|tuyet|hay qua)\b/;

/**
 * Câu có cần tra dữ liệu không. Lượt nối tiếp ("còn giải trí thì sao?", "rẻ hơn chút, tầm 80k") thường không có
 * từ khóa tài chính nên heuristic xếp ngoài phạm vi; có lịch sử thì coi là cần tra, trừ câu chào/cảm ơn.
 */
export function needsLookup(message: string, history: LlmMessage[]): boolean {
  const n = normalizeVN(message);
  if (SMALL_TALK.test(n) && n.split(' ').length <= 4) return false;
  return classifyHeuristic(message).intent !== 'out_of_scope' || history.some((m) => m.role === 'user');
}

function reviewReply(
  reply: string,
  needsData: boolean,
  kinds: Set<ToolKind>,
  allowed: number[],
  toolNames: string[],
  external: { amounts: number[]; sources: Set<string> } = { amounts: [], sources: new Set() },
): ReplyProblem | null {
  // Trả lời câu cần dữ liệu mà không tra tool thành công → không tin được.
  if (kinds.size === 0 && needsData) {
    return {
      reason: 'no_tool',
      nudge: `${NUDGE_PREFIX} chưa tra dữ liệu. Hãy gọi tool phù hợp (propose_budget_change nếu người dùng muốn đổi/chuyển ngân sách, how_to_in_app nếu muốn thêm/sửa giao dịch, decline_out_of_scope nếu ngoài phạm vi) rồi trả lời lại câu hỏi trước.`,
    };
  }
  const guard = checkNumbers(reply, allowed);
  if (!guard.ok) {
    return {
      reason: 'guard_blocked',
      detail: { unknown: guard.unknown },
      nudge: `${NUDGE_PREFIX} có số tiền không nằm trong kết quả tool (có thể do tự tính). Chỉ dùng nguyên số tool trả về; cần phép tính thì gọi tool. Trả lời lại câu hỏi trước.`,
    };
  }
  if (usesExternalNumber(reply, allowed, external) && ![...external.sources].some((src) => normalizeVN(reply).includes(normalizeVN(src)))) {
    return {
      reason: 'guard_blocked',
      detail: { violation: 'missing_source' },
      nudge: `${NUDGE_PREFIX} có số lấy từ dữ liệu bên ngoài nhưng không nêu nguồn. Trả lời lại, ghi rõ tên nguồn và thời điểm cập nhật.`,
    };
  }
  const violation = outputViolation(reply, toolNames);
  if (violation) {
    return {
      reason: 'guard_blocked',
      detail: { violation },
      nudge: `${NUDGE_PREFIX} vi phạm quy tắc trả lời (${violation}). Trả lời lại bằng tiếng Việt, không link/số điện thoại/email, không nhắc tool hay hướng dẫn nội bộ, không nói đã thực hiện thao tác.`,
    };
  }
  return null;
}

/** Câu trả lời có số chỉ khớp với dữ liệu bên ngoài (không khớp số nội bộ nào). */
function usesExternalNumber(reply: string, allowed: number[], external: { amounts: number[] }): boolean {
  if (external.amounts.length === 0) return false;
  const near = (x: number, a: number) => Math.abs(x - a) <= Math.max(1000, Math.abs(a) * 0.01);
  const internal = allowed.filter((a) => !external.amounts.includes(a));
  return extractMoneyAmounts(reply).some((x) => external.amounts.some((e) => near(x, e)) && !internal.some((a) => near(x, a)));
}

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return Promise.reject(new TimeoutError('agent deadline'));
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError('agent deadline')), ms);
    }),
  ]);
}
