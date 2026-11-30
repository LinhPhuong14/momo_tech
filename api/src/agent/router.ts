import type { RecommendationCard } from '@app/shared';
import type { FinanceContext } from '../chat/context';
import { recommendationReply } from '../chat/recommendReply';
import { classifyHeuristic } from '../llm/intent';
import { OUT_OF_SCOPE_REPLY } from '../llm/prompts';
import type { LlmMessage } from '../llm/types';
import { normalizeVN } from '../lib/text';
import { detectInjection } from './policy';
import { APP_ACTION_REPLIES } from './tools';

/**
 * Router trước agent: câu nào KHÔNG cần function calling thì trả lời ngay bằng code (không gọi LLM, vài ms), câu nào
 * cần số liệu thì mới vào vòng tool-use. Chỉ đi đường nhanh khi chắc chắn; còn lại để agent quyết.
 *
 * Đường nhanh:
 * - smalltalk: chào, cảm ơn, tạm biệt (câu ngắn);
 * - write_action: người dùng ra lệnh ghi (thêm khoản, chuyển ngân sách, sửa/xoá giao dịch, đặt lại hạn mức, nhập file);
 *   trợ lý chỉ đọc nên trả hướng dẫn bấm ở đâu, giống tool how_to_in_app;
 * - recommendation: hỏi ăn/mua gì với từ khoá rõ ràng; gợi ý lấy từ dataset (tất định), giống tool find_recommendations;
 * - out_of_scope: chủ đề ngoài ngân sách ở lượt đầu (không có lịch sử, không phải câu hỏi giá cả thị trường).
 * Prompt injection không đi đường nhanh: agent chặn và lui về pipeline như cũ.
 */

export type RouteKind = 'smalltalk' | 'write_action' | 'recommendation' | 'out_of_scope' | 'tools';

export interface FastReply {
  kind: Exclude<RouteKind, 'tools'>;
  reply: string;
  intent: 'financial_query' | 'recommendation_query' | 'out_of_scope';
  cards: RecommendationCard[] | null;
}

const SMALL_TALK = /^(cam on|cam on nhe|cam on ban|thank|thanks|ok|oke|okay|chao|chao ban|xin chao|hi|hello|alo|bye|tam biet|tuyet|hay qua|good)\b/;
const GREET = /^(chao|chao ban|xin chao|hi|hello|alo)\b/;
const BYE = /^(bye|tam biet)\b/;

/** Lệnh ghi rõ ràng: động từ ở đầu câu (có thể kèm "giúp/giùm mình"). Câu hỏi giả định ("nếu mua… thì") không tính. */
const WRITE_RULES: { re: RegExp; action: keyof typeof APP_ACTION_REPLIES }[] = [
  { re: /^(hay |ban |tro ly |vi )?(nhap|import)\b.{0,30}\b(file|csv|excel|sao ke)\b/, action: 'import_csv' },
  { re: /^(hay |ban |tro ly |vi )?(chuyen|dieu chuyen|tai phan bo)\b.{0,40}\b(sang|qua|cho)\b/, action: 'reallocate' },
  { re: /^(hay |ban |tro ly |vi )?(xoa|sua|chinh sua|doi)\b.{0,20}\b(giao dich|khoan chi|khoan)\b/, action: 'edit_transaction' },
  { re: /^(hay |ban |tro ly |vi )?(dat lai|doi|sua|tang|giam|chinh)\b.{0,20}\b(ngan sach|han muc)\b/, action: 'edit_budget' },
  { re: /^(hay |ban |tro ly |vi )?(them|ghi|ghi lai|luu|nhap)\b.{0,30}(\d|\b(giao dich|khoan|chi tieu)\b)/, action: 'add_transaction' },
];

/** Câu hỏi giá cả thị trường / tỷ giá: có thể cần tool bên ngoài nên không xếp ngoài phạm vi ở router. */
const MARKET = /\b(ty gia|usd|eur|do la|yen|won|gia xang|xang dau|gia dien|gia nuoc|lai suat|cpi|lam phat|gia vang)\b/;

/** "Mua iPhone 30 triệu được không?" là câu hỏi khả năng chi, cần số liệu (tính thử), không phải gợi ý. */
const AFFORD = /\b(duoc khong|co duoc khong|co nen|nen khong|du khong|co du|kip khong|co vuot|vuot khong|anh huong)\b/;
const ASK_REC = /\b(goi y|an gi|mua gi|nau gi|uong gi|nen an|nen mua|an o dau|mua o dau)\b/;
const OFF_TOPIC =
  /\b(thoi tiet|tin tuc|bong da|the thao|ca si|phim gi hay|ke chuyen|chuyen cuoi|lam tho|bai tho|viet tho|viet code|lap trinh|code|python|javascript|dich sang|dich giup|giai toan|bai tap|lich su|dia ly|chinh tri|tinh yeu|crush|nguoi yeu|tro choi|game nao|horoscope|tu vi|cung hoang dao|cong thuc nau)\b/;

export function routeMessage(message: string, history: LlmMessage[]): RouteKind {
  if (detectInjection(message)) return 'tools';
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  if (!n) return 'tools';
  const hasHistory = history.some((m) => m.role === 'user');
  if (SMALL_TALK.test(n) && n.split(' ').length <= 5) return 'smalltalk';
  if (WRITE_RULES.some((r) => r.re.test(n)) && !/^neu\b|\bthi sao\b|\bcon bao nhieu\b/.test(n)) return 'write_action';
  const h = classifyHeuristic(message);
  // Gợi ý: chỉ khi hỏi rõ "ăn/mua/nấu gì" hoặc có số tiền; lượt nối tiếp ("rẻ hơn chút") để agent hiểu ngữ cảnh.
  if (h.intent === 'recommendation_query' && !hasHistory && !AFFORD.test(n) && (h.maxBudget !== null || ASK_REC.test(n))) return 'recommendation';
  // Ngoài phạm vi: chỉ chủ đề rõ ràng; câu lạ khác vẫn để agent xét (có thể là câu tài chính diễn đạt lạ).
  if (h.intent === 'out_of_scope' && !hasHistory && !MARKET.test(n) && OFF_TOPIC.test(n)) return 'out_of_scope';
  return 'tools';
}

function smalltalkReply(n: string): string {
  if (GREET.test(n)) return 'Chào bạn! Ví có thể xem ngân sách, dự báo cuối kỳ hay gợi ý chỗ chi vừa túi tiền. Bạn muốn hỏi gì?';
  if (BYE.test(n)) return 'Tạm biệt bạn, hẹn gặp lại nhé!';
  return 'Không có gì! Cần xem ngân sách hay gợi ý chi tiêu thì cứ hỏi Ví nhé.';
}

/** Trả lời tất định cho đường nhanh; `null` nếu câu này cần agent. */
export function fastReply(message: string, history: LlmMessage[], ctx: FinanceContext): FastReply | null {
  const kind = routeMessage(message, history);
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  switch (kind) {
    case 'smalltalk':
      return { kind, reply: smalltalkReply(n), intent: 'out_of_scope', cards: null };
    case 'write_action': {
      const action = WRITE_RULES.find((r) => r.re.test(n))!.action;
      return { kind, reply: APP_ACTION_REPLIES[action], intent: 'financial_query', cards: null };
    }
    case 'recommendation': {
      const h = classifyHeuristic(message);
      const r = recommendationReply(ctx, { ...h, source: 'heuristic' }, message);
      return { kind, reply: r.reply, intent: 'recommendation_query', cards: r.cards.length > 0 ? r.cards : null };
    }
    case 'out_of_scope':
      return { kind, reply: OUT_OF_SCOPE_REPLY, intent: 'out_of_scope', cards: null };
    default:
      return null;
  }
}
