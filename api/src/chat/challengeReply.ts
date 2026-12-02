import { formatVND, type ChallengeResponse, type WeeklyChallenge } from '@app/shared';
import { normalizeVN } from '../lib/text';
import type { ChallengeAction } from '../services/challengeState';

/**
 * Thử thách tuần trong chat: "thử thách tuần này là gì", "nhận thử thách", "đổi thử thách khác", "bỏ qua thử thách".
 * Câu trả lời và thẻ do code soạn từ trạng thái thật (services/challengeState.ts). Nhận / đổi / bỏ qua chỉ xảy ra khi
 * người dùng bấm trên thẻ, giống các thẻ khác trong chat: model không tự ghi.
 */

export type ChallengeAsk = ChallengeAction | 'view';

const MENTION = /\bthu thach\b/;
const ACCEPT = /\b(nhan|tham gia|chap nhan|choi|bat dau|chien|theo)\b/;
const SWAP = /\b(doi|chon) (sang |qua )?(thu thach|danh muc|cai|muc)?\b.{0,12}\b(khac|moi)\b|\bthu thach\b.{0,20}\b(khac|moi hon)\b|\bdoi thu thach\b/;
const SKIP = /\b(bo qua|khong nhan|khong tham gia|khong choi|huy|thoi)\b/;
/** Nói về thử thách nói chung ("tiết kiệm là một thử thách") thì không phải hỏi thử thách tuần. */
const ABOUT_WEEKLY = /\b(tuan|cua (minh|toi|em|chu|co|bac)|hien tai|bay gio|dang co|nay|gi|nao|sao|the nao|ra sao|chua|khong|tien do|con bao nhieu|duoc khong)\b/;

export function challengeAsk(message: string): ChallengeAsk | null {
  const n = normalizeVN(message).replace(/[!?.,…]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!MENTION.test(n)) return null;
  if (SKIP.test(n)) return 'skip';
  if (SWAP.test(n)) return 'swap';
  if (ACCEPT.test(n)) return 'accept';
  return ABOUT_WEEKLY.test(n) ? 'view' : null;
}

const perDay = (left: number, days: number) => Math.floor(left / Math.max(days, 1) / 1000) * 1000;

export interface ChallengeChatReply {
  reply: string;
  /** Thẻ thử thách hiện dưới câu trả lời (null khi tuần này không có). */
  challenge: WeeklyChallenge | null;
  amounts: number[];
}

export function challengeReply(state: ChallengeResponse, ask: ChallengeAsk): ChallengeChatReply {
  const c = state.challenge;
  if (!c) {
    return {
      reply: 'Tuần này chưa có thử thách vì chưa có mục chi nào đặt ngân sách. Bạn đặt ngân sách cho ít nhất một mục chi, mình sẽ đề xuất thử thách hợp với cách chi của bạn.',
      challenge: null,
      amounts: [],
    };
  }
  const goal = `giữ ${c.label} dưới ${formatVND(c.target)} từ nay tới hết Chủ Nhật`;
  const amounts = [c.target, c.spent, Math.abs(c.target - c.spent)];
  if (c.status === 'offered') {
    const lead =
      ask === 'swap'
        ? c.can_swap
          ? `Thử thách đang đề xuất là ${goal}. Bạn bấm "Đổi mục chi" trên thẻ để mình chọn mục chi khác (mỗi tuần đổi được một lần).`
          : `Thử thách tuần này là ${goal}. Tuần này không còn mục chi khác để đổi.`
        : ask === 'skip'
          ? `Thử thách tuần này là ${goal}. Bạn bấm "Bỏ qua tuần này" trên thẻ là xong, tuần sau Ví đề xuất mức mới.`
          : ask === 'accept'
            ? `Thử thách tuần này là ${goal}. Bạn bấm "Nhận thử thách" bên dưới là bắt đầu nhé.`
            : `Thử thách tuần này: ${goal}. Lý do mình chọn mức này ở trên thẻ; bạn bấm "Nhận thử thách" nếu muốn tham gia nhé.`;
    return { reply: lead, challenge: c, amounts };
  }
  if (c.status === 'skipped') {
    return { reply: `Bạn đã bỏ qua thử thách tuần này (${c.label}). Thứ Hai tới mình đề xuất thử thách mới nhé.`, challenge: null, amounts: [] };
  }
  const already = ask === 'accept' ? 'Bạn đã nhận thử thách tuần này rồi. ' : ask === 'swap' || ask === 'skip' ? 'Thử thách tuần này bạn đã nhận nên không đổi hay bỏ được nữa. ' : '';
  const left = c.target - c.spent;
  const progress =
    c.status === 'won'
      ? `Bạn đã thắng: ${c.label} chi ${formatVND(c.spent)} / ${formatVND(c.target)}.`
      : left < 0
        ? `${c.label} đã chi ${formatVND(c.spent)}, vượt ${formatVND(-left)} so với mức ${formatVND(c.target)}, tuần này chưa đạt. Tuần sau mình đề xuất mức mới.`
        : c.days_left > 0
          ? `${c.label} đã chi ${formatVND(c.spent)} / ${formatVND(c.target)}, còn ${formatVND(left)} cho ${c.days_left} ngày (${formatVND(perDay(left, c.days_left))} mỗi ngày).`
          : `${c.label} chi ${formatVND(c.spent)} / ${formatVND(c.target)}, kết quả có ở lần mở app tới.`;
  if (left >= 0 && c.days_left > 0 && c.status !== 'won') amounts.push(perDay(left, c.days_left));
  return { reply: already + progress, challenge: c, amounts };
}
