/**
 * Chuẩn bị câu trả lời của trợ lý để đọc thành tiếng (tiếng Việt). Bộ đọc của trình duyệt đọc "1.760.000đ" thành từng
 * cụm số rời rạc, nên đổi số tiền sang lời: "1 triệu 760 nghìn đồng". Chỉ đổi cách đọc, không đổi giá trị.
 */
function moneyWords(n: number): string {
  if (n === 0) return '0 đồng';
  const parts: string[] = [];
  const ty = Math.floor(n / 1_000_000_000);
  const trieu = Math.floor((n % 1_000_000_000) / 1_000_000);
  const nghin = Math.floor((n % 1_000_000) / 1000);
  const dong = n % 1000;
  if (ty) parts.push(`${ty} tỷ`);
  if (trieu) parts.push(`${trieu} triệu`);
  if (nghin) parts.push(`${nghin} nghìn`);
  if (dong) parts.push(`${dong}`);
  return `${parts.join(' ')} đồng`;
}

export function speakableVI(text: string): string {
  return text
    .replace(/(-?)(\d{1,3}(?:\.\d{3})+|\d+)\s*đ(?![\p{L}])/gu, (_m, sign: string, num: string) => `${sign ? 'âm ' : ''}${moneyWords(Number(num.replace(/\./g, '')))}`)
    .replace(/(\d+)\s*k\b/gi, (_m, n: string) => `${n} nghìn`)
    // "1tr2", "2tr" (cách viết tắt người dùng hay gõ, trợ lý có khi nhắc lại)
    .replace(/(\d+)\s*tr(\d{1,3})?(?![\p{L}])/giu, (_m, n: string, t?: string) => `${n} triệu${t ? ` ${t}` : ''}`)
    .replace(/(\d+)\s*%/g, '$1 phần trăm')
    .replace(/(ngày\s+)?(\d{1,2})\/(\d{1,2})(?!\/)/g, 'ngày $2 tháng $3')
    // Đọc dấu "/" theo nghĩa (giọng đọc hay đọc thành "gạch chéo"): "18 nghìn đồng/ngày" → "mỗi ngày", "X / Y" → "X trên Y"
    .replace(/\s*\/\s*(ngày|tháng|tuần|người|lần|kỳ)(?![\p{L}])/gu, ' mỗi $1')
    .replace(/\s+\/\s+/g, ' trên ')
    .replace(/\s+&\s+/g, ' và ')
    .replace(/[•*#_`]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Cắt chữ thành câu để đọc dần: cắt sau . ! ? … (theo sau là khoảng trắng) hoặc xuống dòng. "1.760.000đ" không bị cắt vì
 * dấu chấm nằm giữa hai chữ số. Câu quá ngắn (dưới MIN_SENTENCE ký tự) gộp với câu sau để bớt lượt gọi giọng đọc.
 * `final` = đã hết chữ: phần còn lại là câu cuối.
 */
export const MIN_SENTENCE = 14;
export function takeSentences(buf: string, final: boolean): { out: string[]; rest: string } {
  const out: string[] = [];
  let rest = buf;
  let carry = '';
  const re = /[.!?…]+(?=\s)|\n+/;
  for (;;) {
    const m = re.exec(rest);
    if (!m) break;
    const end = m.index + m[0].length;
    const piece = (carry + rest.slice(0, end)).replace(/\s+/g, ' ').trim();
    rest = rest.slice(end);
    if (piece.length < MIN_SENTENCE) carry = piece + ' ';
    else {
      out.push(piece);
      carry = '';
    }
  }
  rest = carry + rest;
  if (final && rest.trim()) {
    out.push(rest.trim());
    rest = '';
  }
  return { out, rest };
}

/** Lệnh nói ngắn: "dừng" bỏ câu vừa nói, "nhắc lại" đọc lại câu trả lời gần nhất. Không dùng "thôi"/"huỷ" vì hai từ đó huỷ thẻ đang chờ. */
export function voiceCommand(text: string): 'stop' | 'repeat' | null {
  const t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^vi /, '');
  if (/^(dung|dung lai|ngung|ngung lai|khong gui|dung nghe)( di| nhe)?$/.test(t)) return 'stop';
  if (/^(nhac lai|noi lai|doc lai|lap lai)( di| nhe| giup minh| lan nua| cau vua roi)?$/.test(t)) return 'repeat';
  return null;
}
