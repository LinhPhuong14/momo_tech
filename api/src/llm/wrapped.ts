import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { WrappedCard } from '@app/shared';
import { outputViolation } from '../agent/policy';
import { extractMoneyAmounts } from '../lib/money';
import type { LlmGateway } from './gateway';
import { checkNumbers } from './numberGuard';
import { PROMPT_VERSION } from './prompts';

/**
 * Viết lại câu `line` của các thẻ Tổng kết tháng cho tự nhiên hơn. Một lần gọi cho mọi thẻ, chờ tối đa 1,2s (nhớ lại kết quả theo nội dung thẻ).
 * Đầu vào chỉ có kind, title, value, detail và câu mẫu (không merchant, không tên người). Mỗi câu mới phải qua number guard
 * (chỉ được dùng số tiền có sẵn trong chính thẻ đó), không đổi các số khác (%, ×, số ngày), và qua outputViolation;
 * câu nào không đạt hoặc lỗi/quá giờ thì giữ câu mẫu. Ảnh chia sẻ dùng `share`, không dùng `line`.
 */

export const WRAPPED_TIMEOUT_MS = 1200;
export const WRAPPED_MAX_CHARS = 180;

const SYSTEM = `Bạn viết lại câu mô tả cho các thẻ "Tổng kết tháng" của một ứng dụng quản lý ngân sách.
- Mỗi thẻ: giữ nguyên mọi con số, phần trăm, số ngày, ngày tháng và tên danh mục có trong thẻ; không thêm số mới.
- Tiếng Việt, ấm áp, xưng "bạn", tối đa 25 từ, một câu, không emoji, không dấu ngoặc kép.
- Trả JSON {"lines": ["câu thẻ 1", "câu thẻ 2", ...]} đúng số thẻ và đúng thứ tự.`;

const Out = z.object({ lines: z.array(z.string().max(400)) });

/** Các "số" không phải tiền (42%, ×3,2, 9 ngày, 12/11): câu mới phải giữ đúng tập này. */
function plainNumbers(s: string): string[] {
  return (s.match(/\d+(?:[.,]\d+)?/g) ?? []).sort();
}

function acceptable(card: WrappedCard, line: string): boolean {
  if (!line || line.length > WRAPPED_MAX_CHARS) return false;
  const source = `${card.title} ${card.value} ${card.detail} ${card.line}`;
  if (!checkNumbers(line, extractMoneyAmounts(source)).ok) return false;
  // Mọi chuỗi số trong câu mới phải có trong thẻ (chặn đổi %, số ngày, ngày tháng).
  const allowed = new Set(plainNumbers(source));
  if (plainNumbers(line).some((n) => !allowed.has(n))) return false;
  return outputViolation(line, []) === null;
}

/** Câu đã viết lại theo nội dung thẻ (QC 30/11, PERF): mở lại Tổng kết tháng không phải chờ LLM lần nữa. */
/** Mỗi gateway (mỗi app) một bộ nhớ riêng. */
const caches = new WeakMap<LlmGateway, Map<string, string[]>>();

export async function phraseWrapped(llm: LlmGateway, cards: WrappedCard[], timeoutMs = WRAPPED_TIMEOUT_MS): Promise<WrappedCard[]> {
  if (cards.length === 0 || llm.providerName === 'mock') return cards;
  const input = cards.map((c, i) => ({ the: i + 1, loai: c.kind, tieu_de: c.title, so_lieu: c.value, chi_tiet: c.detail, cau_mau: c.line }));
  const ck = createHash('sha256').update(`${PROMPT_VERSION}|${JSON.stringify(input)}`).digest('hex');
  const apply = (lines: string[]) => cards.map((c, i) => (lines[i] ? { ...c, line: lines[i]! } : c));
  let cache = caches.get(llm);
  if (!cache) caches.set(llm, (cache = new Map()));
  const hit = cache.get(ck);
  if (hit) return apply(hit);
  // Kết quả hợp lệ được nhớ cả khi về sau hạn chờ, để lần mở sau dùng ngay
  const call = llm
    .completeJson({
      tag: 'wrapped',
      tier: 'fast',
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify(input) }],
      maxTokens: 120 * cards.length,
      temperature: 0.5,
      mock: () => JSON.stringify({ lines: cards.map((c) => c.line) }),
    })
    .then(({ data }) => {
      const parsed = Out.safeParse(data);
      if (!parsed.success || parsed.data.lines.length !== cards.length) return null;
      const lines = cards.map((c, i) => {
        const line = parsed.data.lines[i]!.replace(/[*#`"“”]/g, '').replace(/\s+/g, ' ').trim();
        return acceptable(c, line) ? line : c.line;
      });
      if (cache!.size > 300) cache!.clear();
      cache!.set(ck, lines);
      return lines;
    }, () => null);
  const lines = await Promise.race([call, new Promise<null>((res) => setTimeout(() => res(null), timeoutMs))]);
  return lines ? apply(lines) : cards;
}
