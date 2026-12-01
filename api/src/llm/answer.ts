import { formatVND } from '@app/shared';
import type { FinanceContext } from '../chat/context';
import { allowedAmounts, contextForPrompt } from '../chat/context';
import { parseMoney } from '../lib/money';
import { truncateWords } from '../lib/text';
import type { LlmGateway } from './gateway';
import type { IntentResult } from './intent';
import { checkNumbers } from './numberGuard';
import { answerSystem } from './prompts';
import type { LlmMessage } from './types';

export const MAX_WORDS = 80;

/**
 * Câu trả lời mẫu TẤT ĐỊNH (không LLM): dùng cho mock, khi LLM lỗi, hoặc khi number guard chặn.
 * Phải luôn đúng số: đây là lưới an toàn của demo.
 */
export function templateAnswer(ctx: FinanceContext, intent: Pick<IntentResult, 'categoryHint' | 'topic'>): string {
  if (ctx.totalSpent === 0 && ctx.categories.every((c) => c.spent === 0)) {
    return `Tháng này bạn chưa có giao dịch nào. Tổng ngân sách là ${formatVND(ctx.totalLimit)}.`;
  }
  const cat = intent.categoryHint ? ctx.categories.find((c) => c.key === intent.categoryHint) : undefined;
  if (cat && (intent.topic === 'category' || intent.topic === 'overview' || intent.topic === null)) {
    if (cat.limit === null) return `${cat.label} chưa đặt ngân sách; tháng này bạn đã chi ${formatVND(cat.spent)}.`;
    const rem = cat.remaining ?? 0;
    return rem < 0
      ? `${cat.label} đã vượt ngân sách ${formatVND(-rem)} (đã chi ${formatVND(cat.spent)} / ${formatVND(cat.limit)}). Bạn có thể chuyển bớt tiền từ mục còn dư sang để bù.`
      : `Ngân sách ${cat.label} tháng này còn lại ${formatVND(rem)} (đã chi ${formatVND(cat.spent)} / ${formatVND(cat.limit)}), khoảng ${formatVND(cat.perDayLeft ?? 0)} mỗi ngày.`;
  }
  if (intent.topic === 'top_spending' && ctx.top) {
    return `Tháng này bạn chi nhiều nhất cho ${ctx.top.label}: ${formatVND(ctx.top.spent)}.`;
  }
  const over = ctx.categories.filter((c) => c.remaining !== null && c.remaining < 0);
  const near = ctx.categories.filter((c) => c.pct !== null && c.pct >= 0.9 && (c.remaining ?? 0) >= 0);
  // Nói tên mục và số còn/vượt, không chỉ liệt kê nhãn (QC 01/12, AG-002)
  const watch =
    over.length > 0
      ? ` Đang vượt: ${over.map((c) => `${c.label} (vượt ${formatVND(-(c.remaining ?? 0))})`).join(', ')}.`
      : near.length > 0
        ? ` ${near.map((c) => `${c.label} sắp hết, chỉ còn ${formatVND(c.remaining ?? 0)}`).join('; ')}.`
        : '';
  if (intent.topic === 'saving_tips') {
    const loose = [...ctx.categories]
      .filter((c) => c.limit !== null && c.priority === 1)
      .sort((a, b) => b.spent - a.spent)[0];
    return `Bạn đã chi ${formatVND(ctx.totalSpent)} / ${formatVND(ctx.totalLimit)}.${watch}${
      // Khuyên bớt CHI, không khuyên hạ hạn mức (hạ dưới mức đang chi sẽ mâu thuẫn với đề xuất ngân sách, ADR-023)
      loose ? ` Muốn để dành thêm, bạn bớt chi ở ${loose.label} (mục dự phòng) trước.` : ''
    }`;
  }
  const head =
    ctx.totalRemaining >= 0
      ? `Tháng này bạn còn ${formatVND(ctx.totalRemaining)} (đã chi ${formatVND(ctx.totalSpent)} trên ${formatVND(ctx.totalLimit)}).`
      : `Tháng này bạn đã chi ${formatVND(ctx.totalSpent)}, vượt ngân sách ${formatVND(-ctx.totalRemaining)}.`;
  return `${head}${watch}${over.length > 0 || near.length > 0 ? ' Bạn muốn mình xem mục nào tiếp?' : ''}`;
}

export interface AnswerOutcome {
  reply: string;
  usedLlm: boolean;
  guardBlocked: boolean;
}

export async function answerFinancial(
  llm: LlmGateway,
  ctx: FinanceContext,
  intent: IntentResult,
  userText: string,
  history: LlmMessage[],
  appName = 'trợ lý ngân sách',
): Promise<AnswerOutcome> {
  const fallback = templateAnswer(ctx, intent);
  try {
    const res = await llm.complete({
      tag: 'answer',
      tier: 'smart',
      system: answerSystem(appName, contextForPrompt(ctx)),
      messages: [...history.slice(-6), { role: 'user', content: userText }],
      maxTokens: 300,
      temperature: 0.3,
      mock: () => fallback,
    });
    const reply = truncateWords(res.text.replace(/[*#`]/g, '').trim(), MAX_WORDS);
    const userAmount = parseMoney(userText);
    const guard = checkNumbers(reply, allowedAmounts(ctx, userAmount ? [userAmount] : []));
    if (!reply || !guard.ok) return { reply: fallback, usedLlm: false, guardBlocked: !guard.ok };
    return { reply, usedLlm: llm.providerName !== 'mock', guardBlocked: false };
  } catch {
    return { reply: fallback, usedLlm: false, guardBlocked: false };
  }
}
