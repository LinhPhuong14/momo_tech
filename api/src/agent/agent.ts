import type { ChatIntent, RecommendationCard } from '@app/shared';
import { MAX_WORDS } from '../llm/answer';
import type { LlmGateway } from '../llm/gateway';
import { classifyHeuristic } from '../llm/intent';
import { checkNumbers } from '../llm/numberGuard';
import { agentSystem } from '../llm/prompts';
import type { LlmMessage } from '../llm/types';
import { parseMoney } from '../lib/money';
import { truncateWords } from '../lib/text';
import { AGENT_TOOLS, runTool, toolSpecs, type AgentTool, type ToolEnv, type ToolKind } from './tools';

export interface AgentOptions {
  /** Tổng thời gian cho cả vòng lặp (ms). */
  deadlineMs: number;
  maxSteps: number;
  appName?: string;
  tools?: AgentTool<any>[];
  now?: () => number;
}

export interface AgentOutcome {
  reply: string;
  cards: RecommendationCard[] | null;
  intent: Exclude<ChatIntent, 'limit_reached'>;
  toolsUsed: string[];
  steps: number;
}

export type AgentFailureReason = 'timeout' | 'llm_error' | 'guard_blocked' | 'no_tool' | 'max_steps' | 'empty';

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

const SAYS_AI = /(^|[^\p{L}])AI([^\p{L}]|$)/u;

/**
 * Vòng lặp tool-use:
 *   model chọn tool → code chạy tool (số do code tính) → kết quả trả lại model → … → model diễn đạt.
 * - Tool có `final` (gợi ý, từ chối) kết thúc ngay bằng câu tất định, không cần model viết thêm.
 * - Câu cuối của model phải qua number guard với đúng các số tool đã trả về.
 * - Mọi lỗi/timeout/chặn → AgentFailure để orchestrator lui về pipeline.
 */
export async function runAgent(
  llm: LlmGateway,
  env: ToolEnv,
  message: string,
  history: LlmMessage[],
  opts: AgentOptions,
): Promise<AgentOutcome> {
  const now = opts.now ?? Date.now;
  const deadline = now() + opts.deadlineMs;
  const tools = opts.tools ?? AGENT_TOOLS;
  const specs = toolSpecs(tools);
  const system = agentSystem(
    opts.appName ?? 'trợ lý ngân sách',
    env.ctx.today,
    env.ctx.daysLeft,
    env.ctx.categories.map((c) => c.label),
  );

  const userAmount = parseMoney(message);
  const allowed: number[] = userAmount ? [userAmount] : [];
  const kinds = new Set<ToolKind>();
  const toolsUsed: string[] = [];
  const messages: LlmMessage[] = [...history.slice(-6), { role: 'user', content: message }];

  for (let step = 1; step <= opts.maxSteps; step++) {
    const remaining = deadline - now();
    if (remaining <= 0) throw new AgentFailure('timeout', toolsUsed);

    let res;
    try {
      res = await withTimeout(
        llm.complete({
          tag: 'agent',
          tier: 'smart',
          system,
          messages,
          tools: specs,
          maxTokens: 400,
          temperature: 0.2,
          mock: () => '',
        }),
        remaining,
      );
    } catch (err) {
      throw new AgentFailure(err instanceof TimeoutError ? 'timeout' : 'llm_error', toolsUsed, err);
    }

    if (res.toolCalls?.length) {
      messages.push({ role: 'assistant', content: res.text, toolCalls: res.toolCalls });
      // Các tool chỉ đọc nên chạy song song; giữ thứ tự kết quả theo thứ tự gọi.
      const outcomes = await Promise.all(res.toolCalls.map((c) => runTool(c.name, c.arguments, env, tools)));
      for (const [i, call] of res.toolCalls.entries()) {
        const out = outcomes[i]!;
        toolsUsed.push(call.name);
        if (out.kind) kinds.add(out.kind);
        allowed.push(...out.amounts);
        if (out.final) {
          return { reply: out.final.reply, cards: out.final.cards, intent: out.final.intent as AgentOutcome['intent'], toolsUsed, steps: step };
        }
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: out.content });
      }
      continue;
    }

    const reply = truncateWords(res.text.replace(/[*#`]/g, '').trim(), MAX_WORDS);
    if (!reply) throw new AgentFailure('empty', toolsUsed);
    // Model trả lời câu hỏi tài chính mà không tra tool → không tin được, để pipeline xử lý.
    if (kinds.size === 0 && classifyHeuristic(message).intent !== 'out_of_scope') {
      throw new AgentFailure('no_tool', toolsUsed);
    }
    const guard = checkNumbers(reply, allowed);
    if (!guard.ok || SAYS_AI.test(reply)) throw new AgentFailure('guard_blocked', toolsUsed, guard.unknown);
    return {
      reply,
      cards: null,
      intent: kinds.has('finance') ? 'financial_query' : 'out_of_scope',
      toolsUsed,
      steps: step,
    };
  }
  throw new AgentFailure('max_steps', toolsUsed);
}

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError('agent deadline')), ms);
    }),
  ]);
}
