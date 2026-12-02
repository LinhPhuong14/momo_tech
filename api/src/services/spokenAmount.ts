import { normalizeVN } from '../lib/text';

/**
 * Chuẩn hoá cách nói số tiền trước khi bộ tách số (lib/money) đọc:
 * - Số bằng chữ: "năm chục" → "50", "một trăm nghìn" → "100 nghìn", "hai mươi lăm k" → "25 k", "một trăm hai" → "120".
 * - "rưỡi": "2 triệu rưỡi" → "2,5 triệu", "nghìn rưỡi" → "1,5 nghìn", "hai trăm rưỡi" → "250".
 * - Giọng nói tách chữ số: "cafe 4 5k" → "cafe 45k" (hai chữ số đơn liền nhau ngay trước đơn vị).
 * Chỉ đổi cụm chữ số khi chắc là tiền: có "mươi/chục/trăm" hoặc đứng ngay trước đơn vị tiền. Nhờ vậy "thứ hai", "năm nay",
 * "máy bay" không bị đổi. Câu có dấu thì so theo chữ có dấu ("bay" khác "bảy"); câu gõ không dấu thì so theo không dấu.
 */

type Kind = { d: number } | 'muoi' | 'chuc' | 'tram' | 'linh' | 'ruoi';

const ACCENTED: Record<string, Kind> = {
  không: { d: 0 }, một: { d: 1 }, mốt: { d: 1 }, hai: { d: 2 }, ba: { d: 3 }, bốn: { d: 4 }, tư: { d: 4 }, năm: { d: 5 }, lăm: { d: 5 },
  nhăm: { d: 5 }, sáu: { d: 6 }, bảy: { d: 7 }, bẩy: { d: 7 }, tám: { d: 8 }, chín: { d: 9 }, mười: { d: 10 }, mươi: 'muoi', chục: 'chuc',
  trăm: 'tram', linh: 'linh', lẻ: 'linh', rưỡi: 'ruoi',
};
const PLAIN: Record<string, Kind> = {
  khong: { d: 0 }, mot: { d: 1 }, hai: { d: 2 }, ba: { d: 3 }, bon: { d: 4 }, nam: { d: 5 }, lam: { d: 5 }, sau: { d: 6 }, bay: { d: 7 },
  tam: { d: 8 }, chin: { d: 9 }, muoi: 'muoi', chuc: 'chuc', tram: 'tram', linh: 'linh', ruoi: 'ruoi',
};
const UNIT = /^(nghìn|ngàn|nghin|ngan|k|triệu|trieu|tr|củ|cu|tỷ|tỉ|ty|ti|đồng|dong|đ|d|vnd)$/i;
const HAS_DIACRITIC = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const bare = (tok: string) => tok.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '');

function kindOf(tok: string, accented: boolean): Kind | null {
  const w = bare(tok).toLocaleLowerCase('vi');
  if (!w) return null;
  if (accented) return ACCENTED[w] ?? null;
  return PLAIN[normalizeVN(w)] ?? null;
}

/** Giá trị một cụm chữ số; null nếu không đọc được. */
function valueOf(kinds: Kind[]): number | null {
  let total = 0;
  let cur = 0;
  let afterTram = false;
  let afterTens = false;
  // Chữ số đơn vừa đọc mà chưa có "mươi/trăm" phía sau: "bốn lăm" = 45, "ba tư" = 34 (cách nói tắt, QC 02/12 P0 #5)
  let bareDigit = false;
  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i]!;
    if (k === 'linh') {
      afterTram = false;
      bareDigit = false;
      continue;
    }
    if (k === 'muoi' || k === 'chuc') {
      cur = (cur || 1) * 10;
      afterTens = true;
      afterTram = false;
      bareDigit = false;
      continue;
    }
    if (k === 'tram') {
      total += (cur || 1) * 100;
      cur = 0;
      afterTram = true;
      afterTens = false;
      bareDigit = false;
      continue;
    }
    if (k === 'ruoi') {
      // "trăm rưỡi" = +50; "mươi rưỡi" không có nghĩa
      if (!afterTram) return null;
      total += 50;
      afterTram = false;
      continue;
    }
    // "một trăm hai" (hết cụm ngay sau) = 120
    if (afterTram && k.d < 10 && i === kinds.length - 1) {
      total += k.d * 10;
      afterTram = false;
      continue;
    }
    if (afterTens && k.d >= 10) return null;
    if (bareDigit && k.d < 10 && cur > 0 && cur < 10) {
      cur = cur * 10 + k.d;
      bareDigit = false;
      afterTram = false;
      continue;
    }
    bareDigit = k.d > 0 && k.d < 10 && !afterTens;
    cur += k.d;
    afterTram = false;
  }
  const v = total + cur;
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function normalizeSpokenMoney(text: string): string {
  const accented = HAS_DIACRITIC.test(text);
  const parts = text.split(/(\s+)/);
  const toks = parts.filter((_, i) => i % 2 === 0);
  const seps = parts.filter((_, i) => i % 2 === 1);
  let s = '';
  for (let i = 0; i < toks.length; ) {
    // Cụm chữ số dài nhất bắt đầu ở i
    let j = i;
    const kinds: Kind[] = [];
    while (j < toks.length) {
      const k = kindOf(toks[j]!, accented);
      if (!k || (k === 'ruoi' && kinds.length === 0)) break;
      kinds.push(k);
      j++;
      if (/[^\p{L}\d]$/u.test(toks[j - 1]!)) break; // dấu câu cắt cụm
    }
    const nextUnit = j < toks.length && UNIT.test(bare(toks[j]!));
    const hasMultiplier = kinds.some((k) => k === 'muoi' || k === 'chuc' || k === 'tram' || (typeof k === 'object' && k.d === 10));
    const prev = i > 0 ? normalizeVN(bare(toks[i - 1]!)) : '';
    // "phở bò bốn lăm": hai chữ số mà chữ sau là "lăm/nhăm/mốt/tư" chỉ có thể là số (45), dù không kèm đơn vị
    const lastWord = j > i ? bare(toks[j - 1]!).toLocaleLowerCase('vi') : '';
    const pairOnly = kinds.length === 2 && kinds.every((k) => typeof k === 'object' && k.d < 10) && (accented ? ['lăm', 'nhăm', 'mốt', 'tư'] : ['lam']).includes(lastWord);
    const value = kinds.length > 0 && (nextUnit || hasMultiplier || pairOnly) && prev !== 'thu' && prev !== 'ngay' ? valueOf(kinds) : null;
    if (value !== null) {
      const tail = toks[j - 1]!.match(/[^\p{L}\d]+$/u)?.[0] ?? '';
      s += `${value}${tail}${seps[j - 1] ?? ''}`;
      i = j;
    } else {
      s += `${toks[i]!}${seps[i] ?? ''}`;
      i++;
    }
  }
  // "2 triệu rưỡi", "2tr rưỡi", "nghìn rưỡi", "1k rưỡi"
  s = s.replace(/(\d+)\s*(triệu|trieu|tr|nghìn|ngàn|nghin|ngan|k|củ|cu)\s+(?:rưỡi|ruoi)(?![\p{L}\d])/giu, '$1,5 $2');
  s = s.replace(/(?<![\p{L}\d])(nghìn|ngàn|nghin|ngan|triệu|trieu)\s+(?:rưỡi|ruoi)(?![\p{L}\d])/giu, '1,5 $1');
  // "1 triệu hai", "2 củ ba": chữ số đơn ngay sau triệu là hàng trăm nghìn ("1tr2" = 1.200.000), không phải số lượng
  const DIGIT: Record<string, number> = { một: 1, mốt: 1, hai: 2, ba: 3, bốn: 4, tư: 4, năm: 5, lăm: 5, sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9, mot: 1, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9 };
  s = s.replace(/(\d+)\s+(triệu|trieu|củ|cu)\s+(\p{L}+)(?=$|[\s,.;!?])(?!\s+(?:nghìn|ngàn|nghin|ngan|k|người|nguoi|ngày|ngay|tháng|thang|lần|lan|nay|này|nữa|nua|trước|truoc|sau|tới|toi|qua)(?![\p{L}]))/giu, (m, n: string, unit: string, w: string) => {
    const d = DIGIT[(accented ? w : normalizeVN(w)).toLocaleLowerCase('vi')];
    return d === undefined ? m : `${n} ${unit} ${d}`;
  });
  // "bốn người", "ba đứa" (chia tiền): số người bằng chữ → chữ số
  s = s.replace(/(?<![\p{L}\d])(\p{L}+)(\s+)(người|nguoi|đứa|dua)(?![\p{L}])/giu, (m, w: string, sp: string, who: string) => {
    const key = (accented ? w : normalizeVN(w)).toLocaleLowerCase('vi');
    const d = key === 'mười' || key === 'muoi' ? 10 : DIGIT[key];
    return d === undefined ? m : `${d}${sp}${who}`;
  });
  // Giọng nói: "4 5k" → "45k"
  s = s.replace(/(?<![\d.,])(\d) (\d)(\s*(?:k|nghìn|ngàn|nghin|ngan)(?![\p{L}\d]))/giu, '$1$2$3');
  return s;
}
