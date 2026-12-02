import { ASK_WORDS } from '../agent/router';
import { normalizeVN } from '../lib/text';

/**
 * Dọn câu trước mọi đường định tuyến (QC 02/12 vòng 2). Chỉ sửa những kiểu nói rất rõ, còn lại giữ nguyên:
 * - tự sửa số: "ăn sáng 45k, à không, 54k mới đúng", "cà phê 35.000 à nhầm 45.000" → giữ số sau;
 * - phần của mình khi chia đôi: "2 bát phở 90k, chia đôi nên mình chỉ trả 45k" → ghi 45k;
 * - tiếng đệm đầu câu khi nói: "ờ thì cà phê 30k", "ừm, trà sữa 40k"; "với đổ xăng 50k" (không phải câu hỏi);
 * - chữ lặp do nhận dạng giọng nói: "vé xem phim vé 90k".
 */
const MONEY = String.raw`\d+(?:[.,]\d+)*\s*(?:k|nghìn|ngàn|nghin|ngan|tr|triệu|trieu|củ|cu|đ|đồng|dong|vnd)?`;
const FIX_WORD = String.raw`(?:(?:à|ờ|ừ|ơ|á)\s*,?\s*(?:không|nhầm|quên)|nhầm|không phải|ý (?:là|mình là)|sửa lại|đính chính)`;
const SELF_FIX = new RegExp(String.raw`^(.*?)(${MONEY})[\s,.;:–-]*${FIX_WORD}[\s,.;:–-]*(?:là\s+)?(${MONEY})(?:\s*(?:mới (?:đúng|phải)|cơ|nhé|nha))?[\s.!,]*(.*)$`, 'iu');
const HALF = /\b(chia doi|chia hai|chia 2|chia lam hai|chia lam 2|moi nguoi mot nua|share doi)\b/;
const MY_SHARE = new RegExp(String.raw`(?:mình|tôi|em|tao|tớ)\s+(?:chỉ\s+)?(?:phải\s+)?(?:trả|chi|mất|góp)\s+(?:có\s+)?(${MONEY})`, 'iu');
const FILLER = /^\s*(?:ờ|ừ|ừm|ừa|ơ|ầm|âm|um|uhm|ờm)(?:\s*,)?(?:\s+thì)?\s+/iu;

export function tidyMessage(message: string): string {
  let m = message.trim();
  m = m.replace(FILLER, '');

  const fix = m.match(SELF_FIX);
  if (fix) m = `${fix[1]}${fix[3]}${fix[4] ? ` ${fix[4]}` : ''}`.replace(/[\s,]+$/u, '').trim();

  if (HALF.test(normalizeVN(m))) {
    const share = m.match(MY_SHARE);
    if (share) {
      const head = m.split(/[,;]|\s+(?:chia|nên|mà)\s+/u)[0]!;
      if (new RegExp(MONEY + String.raw`\s*$`, 'iu').test(head.trim()) && /\d/.test(head)) m = head.trim().replace(new RegExp(String.raw`${MONEY}\s*$`, 'iu'), share[1]!.trim());
    }
  }

  // "với X 50k" là câu kể khoản chi khi phần sau không có từ hỏi; "với 200k thì ăn gì" giữ nguyên
  const withLead = m.match(/^với\s+(.+)$/iu);
  if (withLead && !m.includes('?') && /\d/.test(withLead[1]!) && !ASK_WORDS.test(normalizeVN(withLead[1]!))) m = withLead[1]!;

  // Chữ đầu lặp lại ngay trước số tiền: "vé xem phim vé 90k"
  m = m.replace(new RegExp(String.raw`^(\p{L}+)(\s+[^\d]+?)\s+\1(\s+${MONEY}.*)$`, 'iu'), '$1$2$3');
  return m;
}
