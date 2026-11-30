import type { DailyInsight } from '@app/shared';
import { outputViolation } from '../agent/policy';
import type { LlmGateway } from './gateway';
import { checkNumbers } from './numberGuard';
import { PROMPT_VERSION } from './prompts';

/**
 * Viết lại câu nhận định của Tổng quan thành một câu ngắn, tự nhiên hơn. Số liệu do code tính (services/insights.ts):
 * model chỉ diễn đạt, câu trả về phải qua number guard và kiểm tra đầu ra của agent; lỗi/quá giờ → câu mẫu.
 * Cache theo (user, ngày, câu mẫu) để mỗi ngày chỉ gọi model tối đa một lần cho cùng một nhận định.
 */

export const INSIGHT_TIMEOUT_MS = 1500;
export const INSIGHT_MAX_CHARS = 160;

const SYSTEM = `Bạn viết lại MỘT câu nhận định chi tiêu cho màn Tổng quan của một ứng dụng quản lý ngân sách.
- Giữ nguyên mọi con số, ngày và tên danh mục trong câu gốc; không thêm số mới.
- Tiếng Việt, thân thiện, xưng "bạn", tối đa 25 từ, một câu, không emoji, không dấu ngoặc kép.
- Chỉ trả về câu đã viết lại.`;

const cache = new Map<string, string>();

export function clearInsightCache(): void {
  cache.clear();
}

export async function rewriteInsight(
  llm: LlmGateway,
  key: string,
  draft: Omit<DailyInsight, 'text' | 'source'>,
  amounts: number[],
  timeoutMs = INSIGHT_TIMEOUT_MS,
): Promise<DailyInsight> {
  const base: DailyInsight = { ...draft, text: draft.fallback, source: 'template' };
  if (llm.providerName === 'mock') return base;
  const ck = `${PROMPT_VERSION}|${key}|${draft.fallback}`;
  const hit = cache.get(ck);
  if (hit) return { ...draft, text: hit, source: 'llm' };
  try {
    const res = await Promise.race([
      llm.complete({
        tag: 'insight',
        tier: 'fast',
        system: SYSTEM,
        messages: [{ role: 'user', content: draft.fallback }],
        maxTokens: 120,
        temperature: 0.4,
        mock: () => draft.fallback,
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
    ]);
    const text = res.text.replace(/[*#`"“”]/g, '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > INSIGHT_MAX_CHARS) return base;
    if (!checkNumbers(text, amounts).ok || outputViolation(text, []) !== null) return base;
    if (cache.size > 500) cache.clear();
    cache.set(ck, text);
    return { ...draft, text, source: 'llm' };
  } catch {
    return base;
  }
}
