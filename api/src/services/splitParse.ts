import type { SplitMemberInput, SplitParseResponse } from '@app/shared';
import { normalizeVN } from '../lib/text';

/**
 * Đọc tin nhắn "chốt đơn" trong nhóm chat thành danh sách ai nợ bao nhiêu. Tất định, không gọi mạng (tên bạn bè không
 * rời máy chủ). Hiểu các dạng thường gặp:
 *   "1. Mai - trà sữa trân châu L 45k"      → Mai 45.000
 *   "Nam: 2 ly lục trà 70k"                  → Nam 70.000
 *   "@Hùng hồng trà 35k + topping 10k"       → Hùng 45.000 (cộng các khoản trên dòng có dấu +)
 *   "Lan 1tr2" / "Tú 25.000đ" / "Bình 30"    → 1.200.000 / 25.000 / 30.000 (số < 1000 hiểu là nghìn)
 *   "ship 15k", "phí giao 20k"               → phí chung, chia đều
 *   "giảm 20k", "voucher -30k"               → giảm chung, chia đều
 *   "tổng 245k"                              → tổng để đối chiếu
 * Cùng một tên xuất hiện nhiều dòng thì cộng dồn.
 */

const AMOUNT_RE = /(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|tr|trieu|cu|d|vnd|dong)?(\d{1,3})?(?![a-z0-9])/g;
const FEE_RE = /^(ship|phi ship|phi giao|phi van chuyen|giao hang|delivery|phi dich vu|service)\b/;
const DISCOUNT_RE = /^(giam|giam gia|voucher|ma giam|khuyen mai|km|discount|tru)\b/;
const TOTAL_RE = /^(tong|tong cong|tong tien|total|tong don)\b/;
const HEADER_RE = /^(chot don|chot|don|order|danh sach|ds|menu)\b/;
const HONORIFIC = /^(anh|chi|em|ban|co|chu|bac|a|c|e|bro|sis)\s+/;

/** Một cụm tiền → VND. "45k" 45.000, "1tr2" 1.200.000, "25.000" 25.000, "30" 30.000. */
export function parseMoney(num: string, unit: string | undefined, tail: string | undefined): number {
  const clean = num.replace(/[.,](?=\d{3}(\D|$))/g, '');
  let v = Number(clean.replace(',', '.'));
  if (!Number.isFinite(v)) return 0;
  // "1tr2" = 1.200.000, "1tr25" = 1.250.000, "1tr395" = 1.395.000: phần sau "tr" là hàng trăm nghìn trở xuống.
  if (unit === 'tr' || unit === 'trieu' || unit === 'cu') v = v * 1_000_000 + (tail ? Number(tail.padEnd(3, '0')) * 1000 : 0);
  else if (unit === 'k' || unit === 'nghin' || unit === 'ngan') v *= 1000;
  else if (v < 1000) v *= 1000; // "Bình 30" trong nhóm chat là 30 nghìn
  return Math.round(v / 1000) * 1000;
}

function amountsIn(n: string): { value: number; start: number; end: number }[] {
  const out: { value: number; start: number; end: number }[] = [];
  for (const m of n.matchAll(AMOUNT_RE)) {
    const value = parseMoney(m[1]!, m[2], m[3]);
    // Bỏ số lượng kiểu "2 ly", "1 cái": số nhỏ đứng ngay trước một từ không phải đơn vị tiền.
    const after = n.slice(m.index! + m[0].length).trimStart();
    if (!m[2] && Number(m[1]) < 20 && /^[a-z]/.test(after)) continue;
    if (value > 0) out.push({ value, start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}

/** Tách tên ở đầu dòng: trước dấu ":" "-" "–", hoặc 1–2 từ viết hoa đầu dòng. */
function nameOf(raw: string): { name: string; rest: string } | null {
  const line = raw.replace(/^\s*(\d+[.)]|[-*•+]|@)\s*/, '').replace(/^@/, '').trim();
  const sep = line.match(/^(.{1,30}?)\s*[:\-–=]\s+(.*)$/);
  if (sep && !/\d/.test(sep[1]!)) return { name: sep[1]!.trim(), rest: sep[2]! };
  const words = line.split(/\s+/);
  const cap = (w: string | undefined) => !!w && /^[A-ZÀ-Ỹ]/.test(w) && !/\d/.test(w);
  if (cap(words[0])) {
    const take = cap(words[1]) && !amountsIn(normalizeVN(words[1]!)).length ? 2 : 1;
    return { name: words.slice(0, take).join(' '), rest: words.slice(take).join(' ') };
  }
  return null;
}

const titleCase = (s: string) => s.replace(/\s+/g, ' ').trim();

export function parseOrderText(text: string): SplitParseResponse {
  const members = new Map<string, SplitMemberInput>();
  const warnings: string[] = [];
  let fee = 0;
  let discount = 0;
  let statedTotal: number | null = null;
  const lines = text
    .split(/\r?\n|;/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 60);
  for (const line of lines) {
    const n = normalizeVN(line).replace(/^\s*(\d+[.)]|[-*•+]|@)\s*/, '');
    const amounts = amountsIn(n);
    if (TOTAL_RE.test(n)) {
      if (amounts.length) statedTotal = amounts[amounts.length - 1]!.value;
      continue;
    }
    if (FEE_RE.test(n)) {
      fee += amounts.reduce((s, a) => s + a.value, 0);
      continue;
    }
    if (DISCOUNT_RE.test(n)) {
      discount += amounts.reduce((s, a) => s + a.value, 0);
      continue;
    }
    if (HEADER_RE.test(n) && amounts.length === 0) continue;
    if (amounts.length === 0) continue;
    const who = nameOf(line);
    if (!who) {
      warnings.push(`Chưa rõ tên ở dòng "${line.slice(0, 40)}", bạn thêm tay nhé.`);
      continue;
    }
    const name = titleCase(who.name);
    // Có dấu "+" thì cộng các khoản trên dòng; không thì lấy số cuối (thường là giá).
    const amount = /\+/.test(line) ? amounts.reduce((s, a) => s + a.value, 0) : amounts[amounts.length - 1]!.value;
    const items = who.rest
      // Chỉ bỏ cụm tiền (có đơn vị, có dấu phân cách nghìn, hoặc số cuối dòng); giữ số lượng như "2 ly".
      .replace(/\d{1,3}(?:[.,]\d{3})+\s*(đ|vnd|VND|đồng)?|\d+(?:[.,]\d+)?\s*(k|K|nghìn|ngàn|tr|triệu|củ|đ|vnd|VND|đồng)\d{0,3}(?![\p{L}\d])|\d+\s*$/gu, '')
      .replace(/[+]/g, ',')
      .replace(/\s+/g, ' ')
      .replace(/\s+,/g, ',')
      .replace(/^[,\s]+|[,\s]+$/g, '')
      .trim();
    const key = normalizeVN(name).replace(HONORIFIC, '');
    const cur = members.get(key);
    if (cur) {
      cur.amount += amount;
      cur.items = [cur.items, items].filter(Boolean).join(', ');
    } else members.set(key, { name, amount, items: items || undefined });
  }
  const list = [...members.values()];
  // Phí / giảm chung chia đều, phần lẻ dồn cho người đầu để tổng khớp.
  if (list.length > 0 && (fee || discount)) {
    const net = fee - discount;
    const each = Math.trunc(net / list.length / 1000) * 1000;
    list.forEach((m, i) => (m.amount += each + (i === 0 ? net - each * list.length : 0)));
  }
  if (statedTotal !== null) {
    const sum = list.reduce((s, m) => s + m.amount, 0);
    if (Math.abs(sum - statedTotal) >= 1000) warnings.push(`Cộng các phần được ${sum.toLocaleString('vi-VN')}đ, khác tổng ghi trong tin nhắn ${statedTotal.toLocaleString('vi-VN')}đ.`);
  }
  if (list.length === 0) warnings.push('Chưa đọc được ai nợ bao nhiêu. Mỗi dòng nên có tên và số tiền, vd "Mai 45k".');
  return { members: list, sharedFee: fee, sharedDiscount: discount, statedTotal, warnings, source: 'text' };
}
