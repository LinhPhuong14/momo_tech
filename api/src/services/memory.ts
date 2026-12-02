import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { MEMORY_MAX_NOTES, MEMORY_NOTE_MAX_CHARS, type MemoryChangeKind, type MemoryChangeProposal } from '@app/shared';
import { detectInjection, neutralize } from '../agent/policy';
import type { MemoryNoteRow, Repo } from '../data/types';
import { normalizeVN } from '../lib/text';
import { isSpendStatement } from './txChange';

/**
 * Ví ghi nhớ: điều người dùng nhờ trợ lý nhớ qua các phiên chat ("nhớ giúp mình là mình đang để dành cho Tết").
 * Theo cùng nguyên tắc với đổi ngân sách và ghi khoản chi (ADR-003): trợ lý chỉ soạn thẻ xem trước; hệ thống lưu khi
 * người dùng bấm Lưu hoặc trả lời "đồng ý". Không nhớ mật khẩu, OTP, số tài khoản hay câu có dấu hiệu chèn chỉ dẫn.
 * Agent đọc các ghi nhớ như dữ liệu (không phải chỉ dẫn); người dùng xem và xoá ở Cài đặt → Ví ghi nhớ.
 */

export const MEMORY_PREFIX = 'mem.';
export const MEMORY_PROPOSAL_TTL_MS = 15 * 60 * 1000;

export const isMemoryProposalId = (id: string) => id.startsWith(MEMORY_PREFIX);

export const MEMORY_EXPIRED_REPLY = 'Thẻ ghi nhớ này đã hết hạn. Bạn nhắn lại điều muốn Ví nhớ nhé.';
export const MEMORY_STALE_REPLY = {
  already: 'Ví đã nhớ điều này rồi.',
  full: `Ví đang nhớ đủ ${MEMORY_MAX_NOTES} điều. Bạn xoá bớt ở Cài đặt → Ví ghi nhớ rồi nhờ lại nhé.`,
  gone: 'Điều này đã được xoá trước đó rồi.',
} as const;
export type MemoryStaleReason = keyof typeof MEMORY_STALE_REPLY;

export class StaleMemoryError extends Error {
  constructor(readonly reason: MemoryStaleReason) {
    super(reason);
  }
}

export const memoryCancelledReply = (kind: MemoryChangeKind) => (kind === 'add' ? 'Được, mình không ghi nhớ gì cả.' : 'Được, mình vẫn nhớ như cũ.');

const HOW_TO = 'Muốn Ví nhớ gì thì nhắn kiểu "nhớ giúp mình là mình đang để dành cho Tết" nhé.';

// ───────── Đọc câu lệnh ─────────

const LEAD = String.raw`(?:(?:vi|ban|tro ly)(?: oi)?,? )?`;
const REMEMBER = new RegExp(
  `^${LEAD}(?:hay |nho |ghi )?(?:ghi nho|nho)(?: (?:giup|gium|dum|ho)(?: minh| toi| em| chu| co| bac| anh| chi)?| cho (?:minh|toi|em))?(?: la| rang| dieu nay| viec nay| cai nay)?\\s*[:,]?\\s+`,
);
/** Có từ đánh dấu là nhờ nhớ thật ("nhớ giúp", "hãy nhớ", "nhớ là", "ghi nhớ:"), không phải "nhớ nhà quá". */
const REMEMBER_MARK = /\b(hay|ghi nho|giup|gium|dum|ho|la|rang|dieu nay|viec nay|cai nay)\b|:/;
const FORGET = new RegExp(
  `^${LEAD}(?:hay |cu )?(?:quen|dung nho|xoa ghi nho|bo ghi nho|xoa dieu nho)(?: di| giup| gium| dum)?(?: minh| toi| em| cho minh)?(?: chuyen| dieu| viec| cai| ghi nho)?(?: la| rang)?(?=\\s|$)`,
);
const FORGET_MARK = /\b(di|giup|gium|dum|chuyen|dieu|viec|cai|ghi nho|dung nho|xoa|bo|het)\b/;
const LIST = /\b(nho gi ve (minh|toi|em)|dang nho (gi|nhung gi|dieu gi)|nho nhung (gi|dieu gi)|ghi nho (cua|ve) (minh|toi)|xem (cac )?ghi nho|(ban|vi) (dang )?nho gi|danh sach ghi nho)\b/;
/** Đuôi lịch sự / thúc giục ở cuối câu, bỏ khỏi nội dung ghi nhớ. */
const POLITE_TAIL = /(?:[\s,.!]+(?:nhe|nha|nghen|di|nua|voi|giup minh|gium minh|dum minh|nhe ban|nha ban|nhe vi|nha vi|ban nhe|ban nha|nhe ban oi|nhe))+[\s.!]*$/;
const QUESTION_TAIL = /(\?|\b(khong|ko|chua|nhi|sao|the nao|bao nhieu)\s*\??)$/;
/** "quên chuyện đó / cái vừa rồi đi": điều vừa nhớ gần nhất. */
const THAT = /^(do|nay|kia|vua roi|vua nay|luc nay|cai do|dieu do|chuyen do|cai vua roi|dieu vua roi|vua nho)$/;
const WRITE_VERB = /^(ghi|luu|nhap|them|xoa|sua|chuyen|dat|doi|tang|giam)\b/;

/** forget: keyword null + latest = "quên chuyện đó đi" (điều vừa nhớ gần nhất). */
export type MemoryCommand = { kind: 'remember'; text: string } | { kind: 'forget'; keyword: string | null; all: boolean; latest?: boolean } | { kind: 'list' };

/** Câu gốc chuẩn hoá khoảng trắng; bỏ dấu giữ nguyên độ dài với tiếng Việt dựng sẵn, nên cắt theo chỉ số trên bản bỏ dấu được. */
function aligned(message: string): { orig: string; n: string } {
  const orig = message.normalize('NFC').replace(/\s+/g, ' ').trim();
  const n = normalizeVN(orig);
  return { orig: n.length === orig.length ? orig : n, n };
}

function stripTail(orig: string, n: string): string {
  const m = POLITE_TAIL.exec(n);
  return (m ? orig.slice(0, m.index) : orig).replace(/[\s,.;:!]+$/, '').trim();
}

/** "nhớ giúp mình…", "quên chuyện…", "Ví nhớ gì về mình?"; câu khác → null. */
export function parseMemoryCommand(message: string): MemoryCommand | null {
  const { orig, n } = aligned(message);
  if (!n) return null;
  if (LIST.test(n)) return { kind: 'list' };

  const f = FORGET.exec(n);
  if (f && (FORGET_MARK.test(f[0]) || POLITE_TAIL.test(n) || /\bhet\b/.test(n))) {
    const restN = n.slice(f[0].length).trim();
    if (/^het\b/.test(restN) || /^(tat ca|moi thu)\b/.test(restN)) return { kind: 'forget', keyword: null, all: true };
    const rest = stripTail(orig.slice(orig.length - restN.length), restN);
    if (!rest || THAT.test(normalizeVN(rest))) return { kind: 'forget', keyword: null, all: false, latest: true };
    return { kind: 'forget', keyword: rest, all: false };
  }

  const r = REMEMBER.exec(n);
  if (r && (REMEMBER_MARK.test(r[0]) || POLITE_TAIL.test(n))) {
    const restN = n.slice(r[0].length).trim();
    const rest = stripTail(orig.slice(orig.length - restN.length), restN);
    const restNorm = normalizeVN(rest);
    // "nhớ ghi lại khoản 50k", "nhớ giúp mình tháng này còn bao nhiêu?": không phải nhờ nhớ, để luồng khác xử lý.
    if (!restNorm || WRITE_VERB.test(restNorm) || QUESTION_TAIL.test(message.trim()) || isSpendStatement(rest)) return null;
    return { kind: 'remember', text: rest };
  }
  return null;
}

// ───────── Nội dung ghi nhớ ─────────

/** Một dòng, không ký tự cấu trúc, viết hoa chữ đầu; độ dài kiểm ở planRemember. */
export function cleanNote(raw: string): string {
  const s = neutralize(raw)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>{}[\]`"\\|]/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;:!-]+|[\s,;:-]+$/g, '')
    .trim();
  return s ? s[0]!.toLocaleUpperCase('vi-VN') + s.slice(1) : s;
}

const SECRET = /\b(mat khau|password|passcode|otp|ma pin|so pin|cvv|cvc|so the|so tai khoan|stk|ma xac nhan|ma xac thuc|ma bi mat|tai khoan ngan hang)\b/;

export const SENSITIVE_REPLY = 'Ví không lưu mật khẩu, mã OTP, số thẻ, số tài khoản hay email. Bạn giữ riêng những thông tin này nhé.';

/**
 * Câu chứa thông tin nhạy cảm (QC 02/12 vòng 2 P0 #3: "nhớ giúp số thẻ 4111 1111 1111 1111 cvv 123" bị soạn thành thẻ ghi
 * 4.111đ): dãy từ 9 chữ số trở lên kể cả khi viết tách nhóm, hoặc từ nhạy cảm (cvv, OTP, mật khẩu, số thẻ…) đi kèm chữ số.
 * Số tiền viết có dấu chấm ("500.000.000") không tính.
 */
export function hasSensitiveData(text: string): boolean {
  const n = normalizeVN(text);
  const digits = text.replace(/\d{1,3}(?:[.,]\d{3})+/g, '').replace(/(\d)[\s.-](?=\d)/g, '$1');
  return /\d{9,}/.test(digits) || (SECRET.test(n) && /\d/.test(text)) || /[\w.+-]+@[\w-]+\.[\w.]+/.test(text);
}

/** Lý do không nên nhớ câu này (thông tin nhạy cảm, chèn chỉ dẫn); null nếu được. */
export function noteProblem(text: string): string | null {
  const n = normalizeVN(text);
  if (detectInjection(text)) return 'Ví không ghi nhớ được câu này. Bạn nhắn điều muốn Ví nhớ về chi tiêu của mình, ví dụ "mình đang để dành cho Tết".';
  // Dãy từ 9 chữ số (số tài khoản, số thẻ, số điện thoại) sau khi bỏ các số tiền viết có dấu chấm như 500.000.000
  const digits = text.replace(/\d{1,3}(?:[.,]\d{3})+/g, '').replace(/[\s.-]/g, '');
  if (SECRET.test(n) || /\d{9,}/.test(digits) || /[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) {
    return SENSITIVE_REPLY;
  }
  return null;
}

// ───────── Soạn thẻ xem trước ─────────

export interface MemoryPlan {
  reply: string;
  /** Chưa ký (id rỗng): orchestrator ký trước khi trả về web. */
  proposal: MemoryChangeProposal | null;
}

function proposal(kind: MemoryChangeKind, text: string, noteId: string | null, now: Date): MemoryChangeProposal {
  return { id: '', kind, text, note_id: noteId, expires_at: new Date(now.getTime() + MEMORY_PROPOSAL_TTL_MS).toISOString() };
}

export async function planRemember(repo: Repo, userId: string, raw: string, now = new Date()): Promise<MemoryPlan> {
  const text = cleanNote(raw);
  if (!text) return { reply: `Bạn muốn Ví nhớ điều gì? ${HOW_TO}`, proposal: null };
  if (text.length > MEMORY_NOTE_MAX_CHARS) {
    return { reply: `Điều này hơi dài để Ví nhớ (tối đa ${MEMORY_NOTE_MAX_CHARS} ký tự). Bạn nói gọn lại một câu nhé.`, proposal: null };
  }
  const problem = noteProblem(text);
  if (problem) return { reply: problem, proposal: null };
  const notes = await repo.listMemoryNotes(userId);
  if (notes.some((x) => normalizeVN(x.text) === normalizeVN(text))) return { reply: MEMORY_STALE_REPLY.already, proposal: null };
  if (notes.length >= MEMORY_MAX_NOTES) return { reply: MEMORY_STALE_REPLY.full, proposal: null };
  return {
    reply: 'Mình sẽ nhớ điều này cho các lần chat sau. Bạn xem lại rồi bấm Lưu nhé (hoặc trả lời "đồng ý").',
    proposal: proposal('add', text, null, now),
  };
}

/** Khớp theo nguyên từ ("đó" không khớp "đồ ăn"). */
function matches(notes: MemoryNoteRow[], keyword: string): MemoryNoteRow[] {
  const words = (t: string) => ` ${normalizeVN(t).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const k = words(keyword).trim();
  return k ? notes.filter((x) => words(x.text).includes(` ${k} `)) : [];
}

const quote = (t: string) => `“${t}”`;

export async function planForget(repo: Repo, userId: string, keyword: string | null, all: boolean, now = new Date(), latest = false): Promise<MemoryPlan> {
  const notes = await repo.listMemoryNotes(userId);
  if (notes.length === 0) return { reply: `Ví chưa nhớ điều gì về bạn cả. ${HOW_TO}`, proposal: null };
  if (all) return { reply: `Ví đang nhớ ${notes.length} điều. Để quên hết, bạn vào Cài đặt → Ví ghi nhớ rồi xoá từng điều nhé.`, proposal: null };
  const hit = keyword ? matches(notes, keyword) : latest ? notes.slice(-1) : [];
  if (hit.length === 1) {
    const x = hit[0]!;
    return { reply: `Mình sẽ quên điều này: ${quote(x.text)}. Bạn bấm Xoá để xác nhận nhé (hoặc trả lời "đồng ý").`, proposal: proposal('delete', x.text, x.id, now) };
  }
  if (hit.length > 1) {
    return { reply: `Có ${hit.length} điều khớp: ${hit.slice(0, 3).map((x) => quote(x.text)).join('; ')}. Bạn nói rõ hơn muốn quên điều nào nhé.`, proposal: null };
  }
  return { reply: `Ví không nhớ điều nào như vậy. ${listText(notes)}`, proposal: null };
}

function listText(notes: MemoryNoteRow[]): string {
  if (notes.length === 0) return `Ví chưa nhớ điều gì về bạn. ${HOW_TO}`;
  const shown = notes.slice(-5).map((x) => quote(x.text));
  const more = notes.length > shown.length ? ` và ${notes.length - shown.length} điều khác` : '';
  return `Ví đang nhớ ${notes.length} điều: ${shown.join('; ')}${more}. Muốn Ví quên điều nào thì nhắn "quên chuyện …", hoặc xoá ở Cài đặt → Ví ghi nhớ.`;
}

export async function memoryListReply(repo: Repo, userId: string): Promise<string> {
  return listText(await repo.listMemoryNotes(userId));
}

/** Câu lệnh ghi nhớ trong chat → câu trả lời và (có thể) thẻ xem trước. */
export async function planMemoryCommand(repo: Repo, userId: string, cmd: MemoryCommand): Promise<MemoryPlan> {
  if (cmd.kind === 'list') return { reply: await memoryListReply(repo, userId), proposal: null };
  if (cmd.kind === 'forget') return planForget(repo, userId, cmd.keyword, cmd.all, new Date(), cmd.latest);
  return planRemember(repo, userId, cmd.text);
}

// ───────── Ký, mở, áp dụng ─────────

export interface SealedMemory {
  kind: MemoryChangeKind;
  text: string;
  noteId: string | null;
}

const sign = (secret: string, body: string) => createHmac('sha256', secret).update(`memory-change|${body}`).digest('base64url');

export function sealMemory(secret: string, userId: string, p: MemoryChangeProposal): MemoryChangeProposal {
  const payload = { u: userId, x: Math.floor(Date.parse(p.expires_at) / 1000), n: randomBytes(6).toString('base64url'), k: p.kind, t: p.text, i: p.note_id };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return { ...p, id: `${MEMORY_PREFIX}${body}.${sign(secret, body)}` };
}

/** Sai chữ ký, của user khác, hết hạn hoặc hỏng → null. */
export function openMemory(secret: string, userId: string, id: string, now = Date.now()): SealedMemory | null {
  if (!isMemoryProposalId(id)) return null;
  const [body, sig, extra] = id.slice(MEMORY_PREFIX.length).split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(sign(secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u: string; x: number; k: MemoryChangeKind; t: string; i: string | null };
    if (p.u !== userId || p.x * 1000 <= now || (p.k !== 'add' && p.k !== 'delete') || typeof p.t !== 'string') return null;
    if (p.k === 'delete' && typeof p.i !== 'string') return null;
    return { kind: p.k, text: p.t, noteId: p.i ?? null };
  } catch {
    return null;
  }
}

/** Lưu hoặc xoá đúng điều trên thẻ; ném StaleMemoryError nếu đã nhớ / đã xoá / đã đủ số ghi nhớ. */
export async function applyMemoryChange(repo: Repo, userId: string, m: SealedMemory): Promise<string> {
  if (m.kind === 'delete') {
    if (!(await repo.deleteMemoryNote(userId, m.noteId!))) throw new StaleMemoryError('gone');
    return `Đã quên điều đó rồi: ${quote(m.text)}.`;
  }
  const notes = await repo.listMemoryNotes(userId);
  if (notes.some((x) => normalizeVN(x.text) === normalizeVN(m.text))) throw new StaleMemoryError('already');
  if (notes.length >= MEMORY_MAX_NOTES) throw new StaleMemoryError('full');
  if (!(await repo.addMemoryNote(userId, m.text))) throw new StaleMemoryError('already');
  return 'Đã nhớ rồi. Từ giờ Ví sẽ để ý điều này khi trả lời bạn; xem hoặc xoá ở Cài đặt → Ví ghi nhớ.';
}
