import { CHAT_MAX_TURNS, type ChatResponse } from '@app/shared';
import { AgentFailure, runAgent } from '../agent/agent';
import { fastReply } from '../agent/router';
import type { AgentEvent } from '../agent/stream';
import type { ExternalSources } from '../external';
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
  /** Nguồn bên ngoài (tỷ giá, tìm kiếm web) cho agent. */
  ext?: ExternalSources;
  /** Ghi 1 dòng `chat_turn` mỗi lượt (pino của request). Không ghi nội dung tin nhắn. */
  log?: ChatLog;
}

export interface ChatLog {
  info(obj: object, msg?: string): void;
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
  /** Có thì stream tiến trình và câu trả lời (agent); đường nhanh và pipeline chỉ trả kết quả cuối. */
  onEvent?: (e: AgentEvent) => void,
): Promise<ChatResponse & { debug?: Record<string, unknown> }> {
  const session = deps.sessions.get(userId, sessionId);
  if (deps.sessions.isFull(session)) {
    return { reply: LIMIT_REPLY, turn_count: session.turns, max_turns: CHAT_MAX_TURNS, intent: 'limit_reached', recommendation_cards: null };
  }

  const ctx = await buildFinanceContext(deps.repo, userId);
  const useAgent = deps.agent !== undefined && deps.llm.providerName !== 'mock' && !isQuickReply(message);

  let out: ChatResult;
  let fallbackDetail: unknown;
  const started = Date.now();
  // Router: câu không cần function calling (chào, lệnh ghi, gợi ý rõ ràng, ngoài phạm vi) → trả lời ngay, không gọi LLM.
  const fast = isQuickReply(message) ? null : fastReply(message, session.history, ctx);
  if (fast) {
    out = { reply: fast.reply, intent: fast.intent, recommendation_cards: fast.cards, debug: { mode: 'fast', route: fast.kind, usedLlm: false } };
  } else if (useAgent) {
    const t0 = Date.now();
    try {
      const a = await runAgent(deps.llm, { repo: deps.repo, userId, ctx, ext: deps.ext }, message, session.history, { ...deps.agent!, onEvent });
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
      fallbackDetail = logDetail(err.detail);
    }
  } else {
    out = await runPipeline(deps.llm, ctx, message, session.history);
  }

  deps.sessions.record(session, message, out.reply);
  const d = out.debug as { mode?: string; toolsUsed?: string[]; steps?: number; fallbackReason?: string; usedLlm?: boolean };
  deps.log?.info(
    {
      chat: {
        mode: d.mode ?? 'pipeline',
        route: (out.debug as { route?: string }).route ?? null,
        intent: out.intent,
        tools: d.toolsUsed ?? [],
        steps: d.steps ?? null,
        fallbackReason: d.fallbackReason ?? null,
        fallbackDetail: fallbackDetail ?? null,
        usedLlm: d.usedLlm ?? null,
        cards: out.recommendation_cards?.length ?? 0,
        turn: session.turns,
        provider: deps.llm.providerName,
        ms: Date.now() - started,
      },
    },
    'chat_turn',
  );
  return {
    reply: out.reply,
    turn_count: session.turns,
    max_turns: CHAT_MAX_TURNS,
    intent: out.intent,
    recommendation_cards: out.recommendation_cards,
    debug: out.debug,
  };
}

/** Chi tiết lỗi agent đủ để chẩn đoán, không kèm nội dung tin nhắn hay lỗi thô của provider. */
function logDetail(detail: unknown): unknown {
  if (typeof detail === 'string') return detail; // loại injection
  if (detail && typeof detail === 'object' && ('violation' in detail || 'unknown' in detail)) return detail;
  if (detail instanceof Error) return detail.name;
  return null;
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
