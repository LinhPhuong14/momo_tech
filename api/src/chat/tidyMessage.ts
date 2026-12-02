import { ASK_WORDS } from '../agent/router';
import { extractMoneyAmounts } from '../lib/money';
import { normalizeVN } from '../lib/text';
import { addDays, todayVN } from '../lib/time';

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

const NUM: Record<string, number> = { hai: 2, ba: 3, bon: 4, nam: 5, sau: 6 };

/** "hôm 30": ngày 30 của tháng này, hoặc tháng trước nếu ngày đó chưa tới (QC vòng 4: trước đây ghi vào hôm nay). */
function dayOfMonth(d: number, today: string): string | null {
  if (d < 1 || d > 31) return null;
  const [y, mo, day] = today.split('-').map(Number) as [number, number, number];
  let year = y;
  let month = mo;
  if (d > day) {
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return addDays(iso, 0) === iso && iso <= today ? `${d}/${month}` : null;
}

/**
 * Phần của mình khi chia đều: "3 đứa ăn hết 450k, mình trả trước, ghi phần của mình thôi" → 150k; "nhậu 300 chia 3" → 100k
 * (QC vòng 4: trước đây ghi cả 450.000đ). Chỉ khi có số người và một số tiền.
 */
function myShare(m: string): string {
  const n = normalizeVN(m);
  const by = /\bchia (?:lam |deu )?(\d|hai|ba|bon|nam|sau)\b(?: nguoi| phan)?/.exec(n);
  const group = /\b(\d|hai|ba|bon|nam|sau) (?:dua|nguoi|thang|ban|chi em|anh em)\b/.exec(n);
  const mine = /\bphan (?:cua )?(?:minh|toi|em)\b/.test(n);
  const count = by ? (NUM[by[1]!] ?? Number(by[1])) : group && mine ? (NUM[group[1]!] ?? Number(group[1])) : 0;
  if (count < 2 || count > 20) return m;
  const rest = n.replace(/\b(\d|hai|ba|bon|nam|sau) (?:dua|nguoi|thang|ban|chi em|anh em)\b/, ' ').replace(/\bchia (?:lam |deu )?\S+/, ' ');
  let amounts = extractMoneyAmounts(rest);
  // Số trần 1 đến 3 chữ số là nghìn đồng ("nhậu 300 chia 3"), như khi ghi chi
  if (amounts.length === 0) amounts = [...rest.matchAll(/(?<![\d.,])(\d{1,3})(?![\d.,])/g)].map((x) => Number(x[1]) * 1000);
  if (amounts.length !== 1) return m;
  const share = Math.round(amounts[0]! / count / 1000) * 1000;
  if (share < 1000) return m;
  const head = m.split(/[,;]/)[0]!
    .replace(/\s*chia\s+(?:làm\s+|đều\s+)?\S+(?:\s+(?:người|phần))?/iu, '')
    .replace(/^(?:\d|hai|ba|bốn|năm|sáu)\s+(?:đứa|người|thằng|bạn|chị em|anh em)\s+/iu, '');
  const out = head.replace(new RegExp(String.raw`${MONEY}`, 'iu'), `${share / 1000}k`).trim();
  // Giữ chữ "phần mình" trong mô tả khi câu chỉ còn động từ ("ăn hết 150k")
  return /^(?:ăn|uống|nhậu|chi|trả)?\s*(?:hết|mất)?\s*\d/iu.test(out) ? out.replace(/^(\D*?)(\d)/u, '$1phần mình $2') : out;
}

const GIVER = String.raw`(?:mẹ|má|bố|ba|ba mẹ|bố mẹ|ông|bà|cô|chú|dì|cậu|anh|chị|bạn|sếp|công ty|người yêu|vợ|chồng)`;
/** "mẹ cho mình 200k" ở đầu câu, còn sau đó là khoản tự chi: bỏ vế tiền nhận để chỉ ghi phần chi. */
const INCOME_HEAD = new RegExp(String.raw`^${GIVER}(?:\s+\S+)?\s+(?:vừa\s+|mới\s+|đã\s+)?(?:cho|tặng|gửi|chuyển|lì xì|biếu|trả lại|trả|hoàn lại|hoàn)\s+(?:lại\s+)?(?:cho\s+)?(?:mình|tôi|em|tớ)\s+${MONEY}\s*[,;.]?\s*(?:(?:và|rồi|xong|thì|nên|sau đó)\s+)?`, 'iu');
/** Lệnh ghi kèm câu hỏi ở đuôi ("ghi cơm trưa 40k rồi cho mình xem còn bao nhiêu"): bỏ đuôi hỏi, thẻ ghi đã nói phần còn lại. */
const ASK_TAIL = /\s*[,;]?\s*(?:rồi|xong|xong rồi|sau đó|với lại|và)\s+(?:(?:nói|kể|cho)\s+(?:cho\s+)?(?:mình|tôi|em)\s+(?:nghe|biết|xem|coi|hay)\b|(?:cho\s+(?:mình|tôi|em)\s+)?(?:xem|biết|coi|hỏi|kiểm tra|tính|báo)\b).*$/iu;
const RECORD_HEAD = /^(?:(?:hãy|bạn|ví|giúp mình|cho mình)\s+)*(?:ghi|lưu|nhập)\b/iu;

/**
 * Câu ghép (QC 02/12 vòng 4, kiểm lại): "mẹ cho mình 200k mình mua sách hết 150k" trước đây bị coi là tiền nhận và mất
 * khoản chi 150k; "ghi giúp mình 40k cơm trưa rồi cho mình xem còn bao nhiêu" chỉ trả số dư, không ra thẻ.
 */
function spendPartOnly(m: string): string {
  const head = INCOME_HEAD.exec(m);
  if (head && head[0].length < m.length && extractMoneyAmounts(normalizeVN(m.slice(head[0].length))).length > 0) m = m.slice(head[0].length);
  if (RECORD_HEAD.test(m) && ASK_TAIL.test(m)) {
    const cut = m.replace(ASK_TAIL, '');
    if (extractMoneyAmounts(normalizeVN(cut)).length > 0) m = cut;
  }
  return m.trim();
}

export function tidyMessage(message: string): string {
  let m = message.trim();
  m = m.replace(FILLER, '');
  // Viết tắt và tiếng lóng hay gặp khi gõ nhanh (QC vòng 4)
  m = m.replace(/\bhqua\b/giu, 'hôm qua').replace(/\bhnay\b/giu, 'hôm nay').replace(/\bhkia\b/giu, 'hôm kia').replace(/(\d+)\s*cành\b/giu, '$1k');
  m = m.replace(/\bhôm\s+(\d{1,2})\b(?!\s*[/\-.:]|\s*(?:k|nghìn|ngàn|tr|triệu|đ)\b)/iu, (all, d: string) => {
    const dm = dayOfMonth(Number(d), todayVN());
    return dm ? `ngày ${dm}` : all;
  });
  m = myShare(m);
  m = spendPartOnly(m);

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
