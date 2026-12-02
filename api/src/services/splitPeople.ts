import { formatVND, type SplitPerson, type SplitView } from '@app/shared';
import { normalizeVN } from '../lib/text';
import { shortDate, todayVN } from '../lib/time';

/**
 * Người hay chia tiền cùng và ai còn nợ (#14, Linh 02/12). Tính từ các khoản chia đã lưu, không thêm bảng:
 * tên gõ khác nhau chỉ hoa/thường, dấu cách hay dấu thanh ("Lan", "lan ", "Lân" không gộp vì khác dấu) thì coi là một người.
 */
const keyOf = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
const PLACEHOLDER = /^người \d+$/i;

export function splitPeople(splits: SplitView[]): { people: SplitPerson[]; maybe_same: string[][] } {
  const by = new Map<string, SplitPerson>();
  for (const s of splits) {
    for (const m of s.members) {
      if (PLACEHOLDER.test(m.name.trim())) continue;
      const k = keyOf(m.name);
      const cur = by.get(k) ?? { name: m.name.trim(), count: 0, last_at: s.createdAt, owed: 0 };
      cur.count += 1;
      cur.owed += Math.max(0, m.amount - m.paid);
      // Tên hiển thị theo cách gõ của lần gần nhất
      if (s.createdAt >= cur.last_at) {
        cur.last_at = s.createdAt;
        cur.name = m.name.trim();
      }
      by.set(k, cur);
    }
  }
  const people = [...by.values()]
    .sort((a, b) => (a.last_at !== b.last_at ? (a.last_at < b.last_at ? 1 : -1) : b.count - a.count));
  // Có thể cùng một người: bỏ dấu giống hệt ("Tùng" / "Tung"), hoặc tên này là phần cuối của tên kia ("Tùng" / "Xuân Tùng")
  const plain = people.map((p) => normalizeVN(p.name).trim());
  const groups: string[][] = [];
  const used = new Set<number>();
  for (let i = 0; i < people.length; i++) {
    if (used.has(i)) continue;
    const g = [i];
    for (let j = i + 1; j < people.length; j++) {
      if (used.has(j)) continue;
      const a = plain[i]!;
      const b = plain[j]!;
      if (a === b || a.endsWith(` ${b}`) || b.endsWith(` ${a}`)) g.push(j);
    }
    if (g.length > 1) {
      g.forEach((x) => used.add(x));
      groups.push(g.map((x) => people[x]!.name));
    }
  }
  return { people, maybe_same: groups };
}

/** Tên gợi ý cho bản nháp chia tiền: người gần đây và hay chia nhất, tối đa `n`. */
export function suggestedPeople(splits: SplitView[], n = 6): string[] {
  return splitPeople(splits).people.slice(0, n).map((p) => p.name);
}

// ───────── "Ai chưa trả tiền lẩu?" ─────────

const STATUS_ASK =
  /\b(ai (chua|con chua|van chua) (tra|chuyen|gui|tra tien|tra no)|ai (con )?no (minh|toi|em|tien)|con ai (chua tra|chua chuyen|no)|(da|duoc) tra (het |du )?chua|thu (lai )?(tien|no) (duoc|chua|bao nhieu)|con (bao nhieu|ai) chua thu|nhac (moi nguoi|ca nhom|nhom|ho|may dua|tui no|[a-z]+) (tra|chuyen)|ai da tra)\b/;

export const isSplitStatusAsk = (message: string) => STATUS_ASK.test(normalizeVN(message));
const firstNameOf = (name: string) => name.trim().split(/\s+/).pop() ?? name;
const isRemindAsk = (message: string) => /\bnhac\b/.test(normalizeVN(message));

const WORDS_IGNORED = new Set(['ai', 'chua', 'tra', 'tien', 'con', 'no', 'minh', 'toi', 'em', 'nhac', 'moi', 'nguoi', 'ca', 'nhom', 'chuyen', 'gui', 'da', 'duoc', 'het', 'du', 'thu', 'lai', 'bao', 'nhieu', 'van', 'ho', 'khoan', 'nhe', 'di', 'giup', 'gium', 'vu', 'bua', 'hom', 'qua', 'nay', 'vay', 'the', 'nao', 'cho', 'voi', 'tui', 'may', 'dua']);

/** Khoản chia mà câu nhắc tới ("tiền lẩu" → khoản "Lẩu"); không nhắc khoản nào thì mọi khoản còn nợ. */
function pickSplits(splits: SplitView[], message: string): SplitView[] {
  const words = normalizeVN(message)
    .replace(/[^a-z ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !WORDS_IGNORED.has(w));
  const open = splits.filter((s) => s.outstanding > 0);
  if (words.length === 0) return open;
  const hit = splits.filter((s) => words.some((w) => normalizeVN(s.title).split(/\s+/).includes(w)));
  // Câu có tên người ("Nam đã trả chưa"): lọc theo người thay vì theo tên khoản
  if (hit.length > 0) return hit;
  const byPerson = splits.filter((s) => s.members.some((m) => words.includes(normalizeVN(m.name).split(/\s+/).pop()!)));
  return byPerson.length > 0 ? byPerson : open;
}

/** Câu trả lời từ dữ liệu chia tiền đã lưu, kèm lời nhắc soạn sẵn khi người dùng nhờ nhắc. Không gọi LLM. */
export function splitStatusReply(splits: SplitView[], message: string): { reply: string; amounts: number[] } {
  if (splits.length === 0) return { reply: 'Bạn chưa có khoản chia tiền nào. Muốn chia, bạn nhắn kiểu "chia tiền lẩu 4 người 1tr2" nhé.', amounts: [] };
  const picked = pickSplits(splits, message);
  const amounts: number[] = [];
  const lines: string[] = [];
  const remind = isRemindAsk(message);
  for (const s of picked.slice(0, 3)) {
    const unpaid = s.members.filter((m) => m.status !== 'paid');
    const when = shortDate(todayVN(new Date(s.createdAt)));
    if (unpaid.length === 0) {
      lines.push(`Khoản "${s.title}" (${when}) mọi người đã trả đủ ${formatVND(s.collected)}.`);
      amounts.push(s.collected);
      continue;
    }
    const who = unpaid.map((m) => {
      const owed = m.amount - m.paid;
      amounts.push(owed, m.paid);
      return m.status === 'partial' ? `${m.name} còn ${formatVND(owed)} (đã trả ${formatVND(m.paid)})` : `${m.name} ${formatVND(owed)}`;
    });
    amounts.push(s.outstanding, s.collected);
    lines.push(`Khoản "${s.title}" (${when}) còn ${unpaid.length} người chưa trả xong, tổng ${formatVND(s.outstanding)}: ${who.join(', ')}.`);
    if (remind) {
      for (const m of unpaid.slice(0, 5)) {
        lines.push(`Gửi ${m.name}: "${firstNameOf(m.name)} ơi, bạn còn ${formatVND(m.amount - m.paid)} tiền ${s.title.toLowerCase()} nhé, chuyển vào ${s.payee.bankShort} ${s.payee.accountMask}, nội dung ${m.memo} giúp mình nha."`);
      }
    }
  }
  if (picked.length > 3) lines.push(`Còn ${picked.length - 3} khoản khác, bạn xem đủ ở Chia tiền nhóm.`);
  const tail = remind ? ' Bạn sao chép từng câu gửi qua Zalo hay Messenger; mỗi người có mã QR riêng ở Chia tiền nhóm.' : ' Ví tự đánh dấu khi tiền về đúng nội dung chuyển khoản.';
  return { reply: `${lines.join(' ')}${tail}`, amounts };
}
