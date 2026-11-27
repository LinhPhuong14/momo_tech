import { CATEGORY_LABELS, CHAT_MAX_TURNS, formatShortVND, formatVND, type ChatResponse } from '@app/shared';
import type { Repo } from '../data/types';
import { answerFinancial } from '../llm/answer';
import type { LlmGateway } from '../llm/gateway';
import { classifyIntent, type IntentResult } from '../llm/intent';
import { LIMIT_REPLY, OUT_OF_SCOPE_REPLY } from '../llm/prompts';
import { recommend } from '../services/recommendation';
import { buildFinanceContext, type FinanceContext } from './context';
import type { SessionStore } from './session';

export interface ChatDeps {
  repo: Repo;
  llm: LlmGateway;
  sessions: SessionStore;
}

/**
 * Pipeline /api/chat:
 * 1. giới hạn phiên → 2. phân loại intent (quick reply → LLM → heuristic)
 * 3. dựng context số liệu (code tính) → 4. rẽ nhánh:
 *    financial: LLM diễn đạt + number guard (fallback câu mẫu)
 *    recommendation: truy vấn dataset + câu dẫn mẫu (không LLM → nhanh, không sai số)
 *    out_of_scope: câu từ chối mẫu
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

  const intent = await classifyIntent(deps.llm, message);
  const ctx = await buildFinanceContext(deps.repo, userId);

  let reply: string;
  let cards: ChatResponse['recommendation_cards'] = null;
  let debug: Record<string, unknown> = { intent };

  if (intent.intent === 'out_of_scope') {
    reply = OUT_OF_SCOPE_REPLY;
  } else if (intent.intent === 'recommendation_query') {
    const r = recommendationReply(ctx, intent, message);
    reply = r.reply;
    cards = r.cards.length > 0 ? r.cards : null;
    debug = { ...debug, budget: r.budget };
  } else {
    const a = await answerFinancial(deps.llm, ctx, intent, message, session.history);
    reply = a.reply;
    debug = { ...debug, usedLlm: a.usedLlm, guardBlocked: a.guardBlocked };
  }

  deps.sessions.record(session, message, reply);
  return { reply, turn_count: session.turns, max_turns: CHAT_MAX_TURNS, intent: intent.intent, recommendation_cards: cards, debug };
}

function recommendationReply(ctx: FinanceContext, intent: IntentResult, text: string) {
  const catKey = intent.categoryHint ?? (intent.intentType === 'food' ? 'food' : 'shopping');
  const cat = ctx.categories.find((c) => c.key === catKey);
  const label = cat?.label ?? CATEGORY_LABELS[catKey as keyof typeof CATEGORY_LABELS] ?? 'danh mục này';

  // Ngân sách: số người dùng nêu; nếu không nêu → phần còn lại chia đều cho số ngày còn lại.
  const derived = intent.maxBudget === null;
  const budget = intent.maxBudget ?? cat?.perDayLeft ?? 0;
  const res = recommend({ intentType: intent.intentType ?? 'food', budget, text });

  if (res.cards.length === 0) {
    const extra = derived && cat && (cat.remaining ?? 0) <= 0 ? ` ${label} tháng này đã hết ngân sách.` : '';
    return { reply: `${res.message ?? ''}${extra}`.trim(), cards: [], budget };
  }

  const short = formatShortVND(budget);
  let intro =
    intent.intentType === 'grocery'
      ? `Với ${short} bạn có thể mua trọn bộ cho bữa ăn tự nấu:`
      : intent.intentType === 'product'
        ? `Với ${short} cho ${label}, đây là vài món đáng cân nhắc:`
        : `Với ${short} cho ${label} hôm nay, đây là một số gợi ý phù hợp:`;
  if (derived) intro = `${label} còn khoảng ${formatVND(budget)} cho hôm nay. ${intro}`;
  // Cảnh báo nhẹ khi số người dùng nêu lớn hơn phần còn lại của danh mục
  if (!derived && cat?.remaining !== null && cat?.remaining !== undefined && budget > cat.remaining) {
    intro += ` Lưu ý: ${label} tháng này chỉ còn ${formatVND(Math.max(0, cat.remaining))}.`;
  }
  return { reply: intro, cards: res.cards, budget };
}
