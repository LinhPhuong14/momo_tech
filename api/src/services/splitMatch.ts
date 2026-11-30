import { formatVND, transferMemo } from '@app/shared';

/**
 * Đối chiếu một khoản tiền về với những người đang nợ trong các khoản chia nhóm.
 * Ngân hàng hiển thị tên người gửi dạng "NGUYEN VAN NAM", còn trong nhóm chat thường gọi "Nam", "a Nam", "Nam béo";
 * nên so theo từng chữ (không dấu), coi trọng tên gọi (chữ cuối) và bỏ các từ xưng hô.
 *
 * Điểm:
 * - nội dung có mã chia (vd "CT7K2") +3, có tên người đó +1;
 * - tên: mọi chữ của tên trong nhóm đều có trong tên người gửi +2,5 (chỉ khớp một phần +1,2);
 * - số tiền: đúng số còn nợ (lệch < 1.000đ) +2,5; ít hơn (trả một phần) +0,8; nhiều hơn +0,4.
 * Quyết định: điểm ≥ 4 và hơn người thứ hai ≥ 1 → tự đánh dấu; ≥ 2,5 → hỏi bạn xác nhận; còn lại → không khớp.
 */

export interface OpenDebt {
  splitId: string;
  splitCode: string;
  splitTitle: string;
  memberId: string;
  name: string;
  owed: number;
}
export interface Incoming {
  senderName: string;
  amount: number;
  memo: string;
}
export interface MatchOutcome {
  decision: 'auto' | 'confirm' | 'none';
  debt: OpenDebt | null;
  score: number;
  reasons: string[];
}

const STOP = new Set(['anh', 'chi', 'em', 'ban', 'co', 'chu', 'bac', 'a', 'c', 'e', 'bro', 'sis', 'chi', 'ong', 'ba', 'thay']);
const words = (s: string) =>
  transferMemo(s)
    .toLowerCase()
    .split(' ')
    .filter((w) => w && !STOP.has(w));

function scoreOne(d: OpenDebt, inc: Incoming): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  const memo = transferMemo(inc.memo);
  if (memo && memo.split(' ').includes(d.splitCode)) {
    score += 3;
    reasons.push(`Nội dung có mã ${d.splitCode} của khoản "${d.splitTitle}".`);
  }
  const nameWords = words(d.name);
  const sender = new Set(words(inc.senderName));
  const memoWords = new Set(words(inc.memo));
  const hit = nameWords.filter((w) => sender.has(w));
  if (nameWords.length > 0 && hit.length === nameWords.length) {
    score += 2.5;
    reasons.push(`Tên người gửi ${transferMemo(inc.senderName)} khớp "${d.name}".`);
  } else if (hit.length > 0) {
    score += 1.2;
    reasons.push(`Tên người gửi có chữ "${hit.join(' ')}" giống "${d.name}".`);
  }
  if (nameWords.length > 0 && nameWords.every((w) => memoWords.has(w))) {
    score += 1;
    reasons.push(`Nội dung ghi tên "${d.name}".`);
  }
  const diff = inc.amount - d.owed;
  if (Math.abs(diff) < 1000) {
    score += 2.5;
    reasons.push(`Số tiền ${formatVND(inc.amount)} đúng bằng phần ${d.name} còn nợ.`);
  } else if (diff < 0) {
    score += 0.8;
    reasons.push(`Số tiền ${formatVND(inc.amount)} ít hơn phần còn nợ ${formatVND(d.owed)} (trả một phần).`);
  } else {
    score += 0.4;
    reasons.push(`Số tiền ${formatVND(inc.amount)} nhiều hơn phần còn nợ ${formatVND(d.owed)}.`);
  }
  return { score, reasons };
}

export function matchIncoming(debts: OpenDebt[], inc: Incoming): MatchOutcome {
  if (debts.length === 0) return { decision: 'none', debt: null, score: 0, reasons: ['Không có khoản chia nhóm nào đang chờ trả.'] };
  const ranked = debts.map((d) => ({ d, ...scoreOne(d, inc) })).sort((a, b) => b.score - a.score);
  const best = ranked[0]!;
  const second = ranked[1]?.score ?? 0;
  if (best.score >= 4 && best.score - second >= 1) return { decision: 'auto', debt: best.d, score: best.score, reasons: best.reasons };
  if (best.score >= 2.5) {
    const why = best.score - second < 1 ? [...best.reasons, `Cũng giống ${ranked[1]!.d.name} trong "${ranked[1]!.d.splitTitle}", bạn chọn giúp nhé.`] : best.reasons;
    return { decision: 'confirm', debt: best.d, score: best.score, reasons: why };
  }
  return { decision: 'none', debt: null, score: best.score, reasons: ['Tên và số tiền không khớp ai đang nợ trong nhóm.'] };
}
