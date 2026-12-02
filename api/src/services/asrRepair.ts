import { normalizeVN } from '../lib/text';
import { searchCatalog } from './catalogSearch';

/**
 * Sửa chữ nhận dạng giọng nói nghe nhầm trước khi đoán ý định (Linh 02/12). Nhận dạng tiếng Việt của trình duyệt hay sai:
 * - dấu thanh ("cà phê" → "ca phế"): các luật so khớp đã bỏ dấu nên không ảnh hưởng ý định, nhưng mô tả khoản chi bị sai;
 * - phụ âm gần nhau: s/x, tr/ch, d/gi/r/v, l/n, cuối n/ng, t/c ("trà xữa", "đổ săng", "chà sữa");
 * - đơn vị tiền ngay sau số: "35 ca", "ba lăm nhìn", "hai chịu".
 * Cách sửa: so "khoá âm" (bỏ dấu, gộp các phụ âm hay nhầm) của từng cụm 2 đến 3 tiếng với từ điển cụm hay nói (tên món mẫu,
 * mục chi, lệnh). Khớp khoá âm mà khác chữ thì thay bằng cụm đúng. Không sửa cụm một tiếng (dễ nhầm "sáng" thành "xăng"),
 * không đụng vào số. Câu gõ tay không dấu thì không sửa (không phải giọng nói).
 */

/** Cụm hay nói khi ghi chi, đã có dấu. Thêm vào đây khi gặp lỗi nghe nhầm mới. */
const PHRASES = [
  'cà phê', 'cà phê sữa', 'cà phê đen', 'trà sữa', 'trà đá', 'trà chanh', 'sinh tố', 'nước mía', 'bánh mì', 'bún bò', 'bún chả', 'bún riêu',
  'cơm tấm', 'cơm gà', 'cơm văn phòng', 'hủ tiếu', 'phở bò', 'phở gà', 'xôi gà', 'bánh cuốn', 'ăn sáng', 'ăn trưa', 'ăn tối', 'ăn vặt',
  'đi chợ', 'siêu thị', 'rau củ', 'trái cây', 'thịt heo', 'thịt bò', 'đổ xăng', 'tiền xăng', 'gửi xe', 'sửa xe', 'rửa xe', 'vé xe',
  'tiền điện', 'tiền nước', 'tiền nhà', 'tiền trọ', 'tiền mạng', 'nạp điện thoại', 'mặt nạ', 'sữa tắm', 'dầu gội', 'kem dưỡng',
  'sữa rửa mặt', 'kem chống nắng', 'son môi', 'nước hoa', 'quần áo', 'áo thun', 'giày dép', 'tai nghe', 'sạc dự phòng', 'xem phim',
  'ngân sách', 'ăn uống', 'mua sắm', 'giải trí', 'di chuyển', 'hóa đơn', 'chuyển tiền', 'tính thử', 'chuỗi ngày', 'trả góp',
];

/** Gộp các âm hay nghe nhầm về một khoá. */
function soundKey(syllable: string): string {
  let s = normalizeVN(syllable).replace(/[^a-z]/g, '');
  s = s.replace(/^tr/, 'ch').replace(/^s/, 'x').replace(/^(gi|r|v)/, 'd').replace(/^l/, 'n').replace(/^gh/, 'g').replace(/^ngh/, 'ng').replace(/^(k|q)/, 'c');
  s = s.replace(/ng$/, 'n').replace(/nh$/, 'n').replace(/c$/, 't').replace(/ch$/, 't');
  return s;
}
const phraseKey = (p: string) => p.split(/\s+/).map(soundKey).join(' ');

let DICT: Map<string, string> | null = null;
/** Từ điển khoá âm → cụm đúng: danh sách cố định + 2 đến 3 tiếng đầu của tên món mẫu. Khoá trùng nhau thì bỏ (không chắc). */
function dict(): Map<string, string> {
  if (DICT) return DICT;
  const all = new Set(PHRASES);
  for (const q of ['a', 'e', 'o', 'i', 'u']) {
    for (const h of searchCatalog({ q, pageSize: 500 }).hits) {
      const words = h.item.name.split(/\s+/);
      for (const n of [2, 3]) if (words.length >= n) all.add(words.slice(0, n).join(' ').toLocaleLowerCase('vi'));
    }
  }
  const m = new Map<string, string>();
  const clash = new Set<string>();
  for (const p of all) {
    if (/\d/.test(p)) continue;
    const k = phraseKey(p);
    const prev = m.get(k);
    if (prev && normalizeVN(prev) !== normalizeVN(p)) clash.add(k);
    else if (!prev) m.set(k, p);
  }
  for (const k of clash) m.delete(k);
  DICT = m;
  return m;
}

const HAS_MARK = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const NUMBER_WORD = /^(\d+(?:[.,]\d+)?|một|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín|mười|mươi|chục|trăm|rưỡi|mốt)$/i;

export interface AsrRepair {
  text: string;
  fixes: { from: string; to: string }[];
}

export function repairAsr(text: string): AsrRepair {
  const fixes: AsrRepair['fixes'] = [];
  if (!HAS_MARK.test(text)) return { text, fixes };
  const toks = text.trim().split(/\s+/);
  // Đơn vị tiền nghe nhầm ngay sau một số
  for (let i = 1; i < toks.length; i++) {
    if (!NUMBER_WORD.test(toks[i - 1]!)) continue;
    const w = toks[i]!.toLocaleLowerCase('vi');
    const to = /^(nhìn|ngìn|nghìn|nghin|nhin|ngin)$/.test(w) ? 'nghìn' : /^(ca|ka|cá|kà)$/.test(w) && /\d$/.test(toks[i - 1]!) ? 'k' : /^(chịu|chiệu|triều|chiều)$/.test(w) ? 'triệu' : null;
    if (to && to !== w) {
      fixes.push({ from: toks[i]!, to });
      toks[i] = to;
    }
  }
  // Cụm 3 rồi 2 tiếng khớp khoá âm với từ điển
  const d = dict();
  const out: string[] = [];
  for (let i = 0; i < toks.length; ) {
    let done = false;
    for (const n of [3, 2]) {
      const win = toks.slice(i, i + n);
      if (win.length < n || win.some((w) => /\d/.test(w))) continue;
      const tail = win[n - 1]!.match(/[^\p{L}]+$/u)?.[0] ?? '';
      const clean = win.map((w) => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')).join(' ');
      const hit = d.get(phraseKey(clean));
      if (!hit) continue;
      const lower = clean.toLocaleLowerCase('vi');
      if (lower !== hit) {
        const cased = /^\p{Lu}/u.test(clean) ? hit[0]!.toLocaleUpperCase('vi') + hit.slice(1) : hit;
        fixes.push({ from: clean, to: cased });
        out.push(cased + tail);
      } else out.push(win.join(' '));
      i += n;
      done = true;
      break;
    }
    if (!done) out.push(toks[i++]!);
  }
  return { text: out.join(' '), fixes };
}
