import { CHAT_MAX_TURNS, type ChatResponse } from '@app/shared';
import { AgentFailure, runAgent } from '../agent/agent';
import type { Repo } from '../data/types';
import { answerFinancial } from '../llm/answer';
import { LlmGateway } from '../llm/gateway';
import { classifyIntent, isQuickReply } from '../llm/intent';
import { LIMIT_REPLY, OUT_OF_SCOPE_REPLY } from '../llm/prompts';
import type { LlmMessage } from '../llm/types';
import { buildFinanceContext, type FinanceContext } from './context';
import { recommendationReply } from './recommendReply';
import type { SessionStore } from './session';

export interface ChatDeps {
  repo: Repo;
  llm: LlmGateway;
  sessions: SessionStore;
  /** Bật chế độ agent có tool (CHAT_AGENT=true). Không có → chỉ dùng pipeline. */
  agent?: { deadlineMs: number; maxSteps: number };
}

/** Gateway mock: pipeline chạy bằng heuristic + câu mẫu, không gọi mạng. Dùng làm đường lui của agent. */
const OFFLINE_LLM = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'mock', LLM_MODEL_SMART: 'mock', LLM_TIMEOUT_MS: 1 });

type ChatResult = Pick<ChatResponse, 'reply' | 'intent' | 'recommendation_cards'> & { debug: Record<string, unknown> };

/**
 * /api/chat:
 * 1. giới hạn phiên → 2. dựng context số liệu (code tính) → 3. trả lời:
 *    - CHAT_AGENT bật + provider thật + không phải quick reply → agent có tool (agent/agent.ts).
 *      Agent lỗi/timeout/bị chặn → pipeline offline (heuristic + câu mẫu, luôn đúng số).
 *    - Ngược lại → pipeline: phân loại intent (quick reply → LLM → heuristic), rồi
 *      financial: LLM diễn đạt + number guard; recommendation: dataset + câu dẫn mẫu; out_of_scope: câu mẫu.
 */
export async function handleChat(
  deps: ChatDeps,
  userId: string,
  sessionId: string,
  message: string,
): Promise<ChatResponse & { debug?: Record<string, unknown> }> {
  const session = deps.sessions.get(userId, sessionId);
  if (deps.sessions.isFull(session)) {
    return { reply: LIMIT_REPLY, turn_count: session.turns, max_turns: CHAT_MAX_TURNS, intent: 'limit_reached', recommendation_cards: null };
  }

  const ctx = await buildFinanceContext(deps.repo, userId);
  const useAgent = deps.agent !== undefined && deps.llm.providerName !== 'mock' && !isQuickReply(message);

  let out: ChatResult;
  if (useAgent) {
    const t0 = Date.now();
    try {
      const a = await runAgent(deps.llm, { repo: deps.repo, userId, ctx }, message, session.history, deps.agent!);
      out = {
        reply: a.reply,
        intent: a.intent,
        recommendation_cards: a.cards,
        debug: { mode: 'agent', toolsUsed: a.toolsUsed, steps: a.steps, usedLlm: true, ms: Date.now() - t0 },
      };
    } catch (err) {
      if (!(err instanceof AgentFailure)) throw err;
      const p = await runPipeline(OFFLINE_LLM, ctx, message, session.history);
      out = { ...p, debug: { ...p.debug, mode: 'agent_fallback', fallbackReason: err.reason, toolsUsed: err.toolsUsed, ms: Date.now() - t0 } };
    }
  } else {
    out = await runPipeline(deps.llm, ctx, message, session.history);
  }

  deps.sessions.record(session, message, out.reply);
  return {
    reply: out.reply,
    turn_count: session.turns,
    max_turns: CHAT_MAX_TURNS,
    intent: out.intent,
    recommendation_cards: out.recommendation_cards,
    debug: out.debug,
  };
}

async function runPipeline(llm: LlmGateway, ctx: FinanceContext, message: string, history: LlmMessage[]): Promise<ChatResult> {
  const intent = await classifyIntent(llm, message);
  if (intent.intent === 'out_of_scope') {
    return { reply: OUT_OF_SCOPE_REPLY, intent: intent.intent, recommendation_cards: null, debug: { mode: 'pipeline', intent } };
  }
  if (intent.intent === 'recommendation_query') {
    const r = recommendationReply(ctx, intent, message);
    return {
      reply: r.reply,
      intent: intent.intent,
      recommendation_cards: r.cards.length > 0 ? r.cards : null,
      debug: { mode: 'pipeline', intent, budget: r.budget },
    };
  }
  const a = await answerFinancial(llm, ctx, intent, message, history);
  return {
    reply: a.reply,
    intent: intent.intent,
    recommendation_cards: null,
    debug: { mode: 'pipeline', intent, usedLlm: a.usedLlm, guardBlocked: a.guardBlocked },
  };
}
