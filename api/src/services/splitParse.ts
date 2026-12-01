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
  // Số tiền trước, tên sau: "35k Bình", "35k - Bình", "trà sữa 35k cho Bình" (QC 01/12)
  const tail = line.match(new RegExp(`^(.*?\\d.*?)\\s*(?:[:\\-–=]\\s*)?(?:cho\\s+)?(${CAP_WORD}(?:\\s+${CAP_WORD})?)\\s*$`, 'u'));
  if (tail && amountsIn(normalizeVN(tail[1]!)).length) return { name: tail[2]!.trim(), rest: tail[1]! };
  return null;
}

const FEE_WORD = /\b(ship|phi ship|phi giao|phi van chuyen|giao hang|delivery|phi dich vu|service|phi)\b/g;
const DISCOUNT_WORD = /\b(giam gia|giam|voucher|ma giam|khuyen mai|km|discount|tru)\b/g;

/** Chia các số trên một dòng phí/giảm theo từ khoá đứng gần nhất phía trước (không có thì theo từ khoá đầu dòng). */
function feeAndDiscount(n: string, amounts: { value: number; start: number }[]): { fee: number; discount: number } {
  const marks = [
    ...[...n.matchAll(FEE_WORD)].map((m) => ({ at: m.index!, kind: 'fee' as const })),
    ...[...n.matchAll(DISCOUNT_WORD)].map((m) => ({ at: m.index!, kind: 'discount' as const })),
  ].sort((a, b) => a.at - b.at);
  const out = { fee: 0, discount: 0 };
  for (const a of amounts) {
    const kind = [...marks].reverse().find((m) => m.at < a.start)?.kind ?? marks[0]?.kind ?? 'fee';
    out[kind] += a.value;
  }
  return out;
}

const titleCase = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Chia đều `total` cho các tên, phần lẻ dồn cho người đầu để tổng khớp. */
function evenly(names: string[], total: number, items?: string): SplitMemberInput[] {
  const each = Math.trunc(total / names.length / 1000) * 1000;
  return names.map((name, i) => ({ name, amount: each + (i === 0 ? total - each * names.length : 0), items }));
}

const CAP_WORD = '(?<![\\p{L}\\d])\\p{Lu}\\p{L}*';
const MONEY_SRC = '\\d{1,3}(?:[.,]\\d{3})+\\s*(?:đ|vnd|VND)?|\\d+(?:[.,]\\d+)?\\s*(?:k|K|nghìn|ngàn|tr|triệu|củ)\\d{0,3}(?![\\p{L}\\d])';

/**
 * Các dạng gom cả nhóm trên một dòng (QC 30/11, SPLIT-PARSE):
 *   "chia tiền lẩu 1tr2 An 300k Bình 450k Chi 450k" → mỗi người số của mình, số đứng trước tên đầu tiên là tổng
 *   "lẩu 1tr2 cả nhóm 4 người"                        → chia đều 4 phần, tên tạm "Người 1..4"
 *   "Tiền trà sữa 120k: An, Bình, Chi"                → chia đều cho các tên sau dấu ":"
 */
function groupLine(line: string, n: string): { members: SplitMemberInput[]; total: number | null } | null {
  let pairs = [...line.matchAll(new RegExp(`(${CAP_WORD}(?:\\s+${CAP_WORD})?)\\s*:?\\s*(${MONEY_SRC})`, 'gu'))];
  // Số trước tên: "35k Bình, 40k An"
  let reversed = false;
  if (pairs.length < 2) {
    const rev = [...line.matchAll(new RegExp(`(${MONEY_SRC})\\s*(?:[:\\-–]\\s*)?(${CAP_WORD}(?:\\s+${CAP_WORD})?)`, 'gu'))];
    if (rev.length >= 2) {
      pairs = rev;
      reversed = true;
    }
  }
  if (pairs.length >= 2) {
    const members = pairs.map((m) => {
      const [a] = amountsIn(normalizeVN(reversed ? m[1]! : m[2]!));
      return { name: titleCase(reversed ? m[2]! : m[1]!), amount: a?.value ?? 0 };
    });
    if (members.every((m) => m.amount > 0)) {
      const lead = amountsIn(normalizeVN(line.slice(0, pairs[0]!.index!)));
      return { members, total: lead.length ? lead[lead.length - 1]!.value : null };
    }
  }
  const amounts = amountsIn(n);
  const people = n.match(/(?:ca nhom|chia deu|chia)?\s*(\d{1,2})\s*nguoi\b/);
  if (people && amounts.length >= 1) {
    const count = Number(people[1]);
    if (count >= 2 && count <= 40) {
      const total = amounts[amounts.length - 1]!.value;
      return { members: evenly(Array.from({ length: count }, (_, i) => `Người ${i + 1}`), total), total };
    }
  }
  const colon = line.match(/^(.*?):\s*([^:\d]+)$/u);
  if (colon && amounts.length >= 1) {
    const names = colon[2]!.split(/\s*(?:,|\bvà\b|&)\s*/u).map((x) => x.trim()).filter(Boolean);
    if (names.length >= 2 && names.every((x) => new RegExp(`^${CAP_WORD}(?:\\s+${CAP_WORD})?$`, 'u').test(x))) {
      const total = amountsIn(normalizeVN(colon[1]!)).pop()?.value;
      const items = colon[1]!.replace(new RegExp(MONEY_SRC, 'gu'), '').replace(/^\s*tiền\s+/iu, '').trim() || undefined;
      if (total) return { members: evenly(names, total, items), total };
    }
  }
  return null;
}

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
    if (FEE_RE.test(n) || DISCOUNT_RE.test(n)) {
      // Một dòng có thể gộp cả phí lẫn giảm ("ship 15k giảm 20k", QC 01/12 S19): mỗi số thuộc từ khoá đứng ngay trước nó
      const s = feeAndDiscount(n, amounts);
      fee += s.fee;
      discount += s.discount;
      continue;
    }
    if (HEADER_RE.test(n) && amounts.length === 0) continue;
    if (amounts.length === 0) continue;
    const group = groupLine(line, n);
    if (group) {
      for (const m of group.members) {
        const key = normalizeVN(m.name).replace(HONORIFIC, '');
        const cur = members.get(key);
        if (cur) cur.amount += m.amount;
        else members.set(key, m);
      }
      if (group.total !== null && statedTotal === null) statedTotal = group.total;
      continue;
    }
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
