import { randomInt, randomUUID } from 'node:crypto';
import { formatVND, transferMemo, vietQrPayload, type FundView } from '@app/shared';
import type { FundEntry, FundRow } from '../data/fundTypes';
import type { Repo } from '../data/types';
import { normalizeVN } from '../lib/text';
import { bankOf } from './bankLink';

/** Quỹ chung nhóm (#14): số liệu tính từ các lần góp/chi đã lưu. Xem data/fundTypes.ts. */

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Mã quỹ bắt đầu bằng Q (khoản chia tiền bắt đầu bằng C) để tiền về không bị nhầm giữa hai loại. */
export const newFundCode = () => 'Q' + Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
const firstName = (name: string) => transferMemo(name).split(' ').filter(Boolean).pop() ?? '';
export const fundMemo = (code: string, name: string) => transferMemo(`${code} ${firstName(name)}`);

export function fundTotals(f: FundRow) {
  const contributed = f.entries.filter((e) => e.kind === 'contribution').reduce((s, e) => s + e.amount, 0);
  const spent = f.entries.filter((e) => e.kind === 'expense').reduce((s, e) => s + e.amount, 0);
  return { contributed, spent, balance: contributed - spent };
}

export function fundView(f: FundRow): FundView {
  const bank = f.payeeBank ? bankOf(f.payeeBank) : null;
  const byMember = new Map<string, number>();
  for (const e of f.entries) if (e.kind === 'contribution' && e.memberId) byMember.set(e.memberId, (byMember.get(e.memberId) ?? 0) + e.amount);
  const members = f.members.map((m) => {
    const contributed = byMember.get(m.id) ?? 0;
    const owed = Math.max(0, m.pledge - contributed);
    const memo = m.isMe ? null : fundMemo(f.code, m.name);
    return {
      id: m.id,
      name: m.name,
      is_me: m.isMe,
      pledge: m.pledge,
      contributed,
      owed,
      memo,
      qr: !m.isMe && owed > 0 && f.payeeBank && f.payeeAccount ? vietQrPayload({ bankCode: f.payeeBank, account: f.payeeAccount, amount: owed, memo: memo! }) : null,
    };
  });
  const names = new Map(f.members.map((m) => [m.id, m.name]));
  const t = fundTotals(f);
  return {
    id: f.id,
    code: f.code,
    title: f.title,
    category: f.category,
    created_at: f.createdAt,
    closed: f.closedAt !== null,
    payee:
      f.payeeBank && f.payeeAccount
        ? { bankCode: f.payeeBank, bankShort: bank?.shortName ?? f.payeeBank, accountMask: `•••• ${f.payeeAccount.slice(-4)}`, name: f.payeeName ?? '' }
        : null,
    members,
    entries: [...f.entries]
      .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
      .map((e) => ({ id: e.id, kind: e.kind, member_id: e.memberId, member_name: e.memberId ? (names.get(e.memberId) ?? null) : null, amount: e.amount, description: e.description, date: e.date, source: e.source })),
    pledged: f.members.reduce((s, m) => s + m.pledge, 0),
    contributed: t.contributed,
    spent: t.spent,
    balance: t.balance,
    my_contribution: f.members.filter((m) => m.isMe).reduce((s, m) => s + (byMember.get(m.id) ?? 0), 0),
    spent_per_member: f.members.length ? Math.round(t.spent / f.members.length / 1000) * 1000 : 0,
  };
}

export const newEntry = (e: Omit<FundEntry, 'id' | 'createdAt'>): FundEntry => ({ ...e, id: randomUUID(), createdAt: new Date().toISOString() });

/**
 * Ghi thay đổi với thử lại khi request khác vừa ghi (đổi có điều kiện theo version). `change` nhận bản mới nhất, trả
 * bản vá hoặc ném lỗi. Hết lượt thử thì ném lỗi để route trả 409.
 */
export async function updateFundWithRetry(
  repo: Repo,
  userId: string,
  id: string,
  change: (f: FundRow) => Promise<Parameters<Repo['funds']['updateFund']>[3]> | Parameters<Repo['funds']['updateFund']>[3],
): Promise<FundRow | null> {
  for (let i = 0; i < 4; i++) {
    const f = await repo.funds.getFund(userId, id);
    if (!f) return null;
    const patch = await change(f);
    const out = await repo.funds.updateFund(userId, id, f.version, patch);
    if (out) return out;
  }
  throw new Error('fund_busy');
}

// ───────── Tiền về khớp lần góp quỹ ─────────

/** Tiền về có nội dung chứa mã quỹ và tên một thành viên còn thiếu: ghi thành lần góp. */
export function matchFundIncoming(funds: FundRow[], inc: { senderName: string; amount: number; memo: string }): { fund: FundRow; memberId: string } | null {
  const memo = normalizeVN(inc.memo).toUpperCase();
  for (const f of funds) {
    if (f.closedAt || !memo.includes(f.code)) continue;
    const view = fundView(f);
    const sender = normalizeVN(inc.senderName).split(/\s+/).pop() ?? '';
    const m =
      view.members.find((x) => !x.is_me && x.memo && memo.includes(x.memo.split(' ').pop()!.toUpperCase())) ??
      view.members.find((x) => !x.is_me && normalizeVN(x.name).split(/\s+/).pop() === sender);
    if (m) return { fund: f, memberId: m.id };
  }
  return null;
}

/** Người còn thiếu tiền góp (cho luồng ngân hàng mô phỏng sinh tiền về). */
export function fundDebts(funds: FundRow[]): { name: string; owed: number; code: string }[] {
  return funds.filter((f) => !f.closedAt).flatMap((f) => fundView(f).members.filter((m) => !m.is_me && m.owed > 0).map((m) => ({ name: m.name, owed: m.owed, code: f.code })));
}

// ───────── Trợ lý: "quỹ Đà Lạt còn bao nhiêu", "ai chưa góp quỹ" ─────────

const FUND_WORD = /\bquy\b/;
const NOT_GROUP_FUND = /\bquy (dau tu|tiet kiem|khan cap|du phong|huu tri|mo|etf|co phieu|trai phieu)\b|chung chi quy/;
const STATUS = /\b(con bao nhieu|con nhieu khong|con du|so du|ai chua gop|ai chua dong|ai da gop|ai gop|con ai|ai con thieu|ai thieu|thieu bao nhieu|chi (gi|bao nhieu|nhung gi)|da chi|tinh hinh|the nao|ra sao|bao nhieu roi|gop duoc|thu duoc)\b/;

export const isFundAsk = (message: string) => {
  const n = normalizeVN(message);
  return FUND_WORD.test(n) && !NOT_GROUP_FUND.test(n) && STATUS.test(n);
};

const IGNORE = new Set(['quy', 'chung', 'nhom', 'con', 'bao', 'nhieu', 'ai', 'chua', 'gop', 'dong', 'da', 'thieu', 'chi', 'gi', 'so', 'du', 'tinh', 'hinh', 'the', 'nao', 'ra', 'sao', 'roi', 'duoc', 'thu', 'tien', 'minh', 'cua', 'cho', 'nhung', 'khong', 'nhe', 'vay', 'di', 'nay']);

export function fundStatusReply(funds: FundRow[], message: string): { reply: string; amounts: number[] } {
  const open = funds.filter((f) => !f.closedAt);
  if (open.length === 0) return { reply: 'Bạn chưa có quỹ chung nào. Tạo quỹ ở Chia tiền nhóm, mục Quỹ chung: đặt tên quỹ, ai góp bao nhiêu, rồi ghi các khoản chi từ quỹ.', amounts: [] };
  const words = normalizeVN(message).replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !IGNORE.has(w));
  const hit = open.filter((f) => words.some((w) => normalizeVN(f.title).split(/\s+/).includes(w)));
  // "Quỹ Hội An còn bao nhiêu" mà không có quỹ Hội An: nói không có, không trả số của quỹ khác (QC 02/12 vòng 6 N06)
  const named = fundNameIn(message);
  if (named && hit.length === 0) {
    return { reply: `Chưa có quỹ nào tên "${named}". Quỹ đang mở: ${open.map((f) => `"${f.title}"`).join(', ')}.`, amounts: [] };
  }
  const picked = (hit.length ? hit : open).slice(0, 3);
  const asksWho = /\b(ai|thieu|chua gop|chua dong)\b/.test(normalizeVN(message));
  const amounts: number[] = [];
  const lines = picked.map((f) => {
    const v = fundView(f);
    amounts.push(v.balance, v.contributed, v.spent);
    const head = `Quỹ "${v.title}" còn ${formatVND(v.balance)}: đã góp ${formatVND(v.contributed)}, đã chi ${formatVND(v.spent)}.`;
    const owing = v.members.filter((m) => m.owed > 0);
    owing.forEach((m) => amounts.push(m.owed));
    const who = owing.length
      ? `Còn thiếu: ${owing.map((m) => `${m.is_me ? 'bạn' : m.name} ${formatVND(m.owed)}`).join(', ')}.`
      : v.pledged > 0
        ? 'Mọi người đã góp đủ.'
        : '';
    const last = v.entries.find((e) => e.kind === 'expense');
    if (last && !asksWho) amounts.push(last.amount);
    return [head, who, last && !asksWho ? `Khoản chi gần nhất: ${last.description} ${formatVND(last.amount)}.` : ''].filter(Boolean).join(' ');
  });
  return { reply: lines.join(' '), amounts };
}

/** Tên quỹ người dùng nêu ("quỹ Hội An còn bao nhiêu" → "Hội An"), giữ dấu; không nêu → null. */
function fundNameIn(message: string): string | null {
  const m = /\bqu[ỹy]\s+((?:[\p{Lu}][\p{L}]*\s*){1,4})/u.exec(message);
  const name = m?.[1]?.trim();
  return name && !/^(Chung|Nhóm)$/i.test(name) ? name : null;
}

// ───────── Trợ lý: "Tùng vừa góp quỹ 500k", "ghi giúp mình góp quỹ Đà Lạt 1 triệu" ─────────

const CONTRIBUTE = /\b(gop|dong|nop|chuyen vao|bo vao|gui vao)\b/;
/** Tự xưng, so trên chữ có dấu: "Minh" là tên người, "mình" là bạn. */
const ME = /^(mình|tôi|tui|em|tao|tớ|anh|chị)$/;
/** Góp quỹ lớn hơn mức này thì không ghi từ chat, hỏi lại ở màn Quỹ chung (QC 02/12 vòng 6 F13). */
export const FUND_CHAT_MAX = 50_000_000;
export const FUND_MAX_ENTRIES = 500;
const SUBJECT_FILLER = new Set(['vua', 'da', 'moi', 'ghi', 'giup', 'gium', 'dum', 'cho', 'nhe', 'la', 'ban', 'roi', 'hom', 'nay', 'qua', 'sang', 'toi', 'chieu', 'ca', 'luc', 'nua', 'them', 'tien', 'cung']);

export type FundContribution =
  | { kind: 'record'; fund: FundRow; memberId: string; amount: number }
  | { kind: 'reply'; reply: string; suggestions: string[] };

/**
 * Câu kể một lần góp quỹ chung (QC 02/12 vòng 6 N08, N27): trước đây thành khoản chi cá nhân ở Khác. Trả quỹ và người góp
 * để ghi; thiếu thông tin thì câu hỏi lại. null khi câu không phải góp quỹ (hỏi số dư, quỹ đầu tư, không có số tiền).
 */
export function fundContributionOf(message: string, funds: FundRow[], amounts: number[]): FundContribution | null {
  const n = normalizeVN(message);
  if (!FUND_WORD.test(n) || NOT_GROUP_FUND.test(n) || !CONTRIBUTE.test(n) || isFundAsk(message) || /\?\s*$/.test(message)) return null;
  if (amounts.length !== 1 || amounts[0]! <= 0) return null;
  const amount = amounts[0]!;
  const open = funds.filter((f) => !f.closedAt);
  if (open.length === 0) {
    return { kind: 'reply', reply: 'Bạn chưa có quỹ chung nào nên Ví chưa ghi lần góp này. Tạo quỹ ở Chia tiền nhóm, mục Quỹ chung, rồi ghi lại nhé.', suggestions: [] };
  }
  const words = n.replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !IGNORE.has(w));
  const hit = open.filter((f) => words.some((w) => normalizeVN(f.title).split(/\s+/).includes(w)));
  const named = fundNameIn(message);
  if (named && hit.length === 0) {
    return { kind: 'reply', reply: `Chưa có quỹ nào tên "${named}" nên Ví chưa ghi. Quỹ đang mở: ${open.map((f) => `"${f.title}"`).join(', ')}.`, suggestions: [] };
  }
  const fund = hit.length === 1 ? hit[0]! : open.length === 1 ? open[0]! : null;
  // Người góp: tên thành viên có trong câu, hoặc "mình/tôi" hay không nêu ai thì là bạn
  const prefix = n.split(CONTRIBUTE)[0]!.split(/\s+/).filter(Boolean);
  const rawPrefix = message.toLowerCase().split(/\s+/).filter(Boolean).slice(0, prefix.length);
  const keep = prefix.map((w, i) => ({ w, raw: rawPrefix[i] ?? w })).filter((x) => !SUBJECT_FILLER.has(x.w));
  // Tên thành viên: so chữ có dấu trước; gõ không dấu ("tung vua gop") thì so không dấu, trừ chữ tự xưng ("mình" không phải Minh)
  const rawWords = keep.map((x) => x.raw.replace(/[^\p{L}]/gu, ''));
  const plain = keep.filter((x) => !ME.test(x.raw.replace(/[^\p{L}]/gu, ''))).map((x) => x.w);
  const memberIn = (f: FundRow) =>
    f.members.find((m) => !m.isMe && m.name.toLowerCase().split(/\s+/).some((w) => w.length >= 2 && rawWords.includes(w))) ??
    f.members.find((m) => !m.isMe && normalizeVN(m.name).split(/\s+/).some((w) => w.length >= 2 && plain.includes(w)));
  if (!fund) {
    const titles = (hit.length ? hit : open).slice(0, 3);
    return {
      kind: 'reply',
      reply: `Bạn ghi lần góp ${formatVND(amount)} vào quỹ nào? Đang mở: ${titles.map((f) => `"${f.title}"`).join(', ')}.`,
      suggestions: titles.map((f) => `${message.trim().replace(/\s*[.!]+$/, '')} quỹ ${f.title}`.replace(/\bquỹ\b(?=.*\bquỹ\b)/i, '').replace(/\s+/g, ' ').trim()),
    };
  }
  const other = memberIn(fund);
  const meMember = fund.members.find((m) => m.isMe);
  const someoneElse = keep.length > 0 && !keep.every((x) => ME.test(x.raw.replace(/[^\p{L}]/gu, '')));
  if (!other && someoneElse) {
    return { kind: 'reply', reply: `Quỹ "${fund.title}" chưa có người tên này. Thêm người đó ở Chia tiền nhóm, mục Quỹ chung, rồi ghi lần góp nhé.`, suggestions: [] };
  }
  const member = other ?? meMember;
  if (!member) return { kind: 'reply', reply: `Quỹ "${fund.title}" chưa có bạn trong danh sách góp, bạn thêm ở mục Quỹ chung nhé.`, suggestions: [] };
  if (amount > FUND_CHAT_MAX) {
    return { kind: 'reply', reply: `Lần góp ${formatVND(amount)} lớn hơn bình thường nên Ví chưa ghi. Nếu đúng, bạn ghi ở Chia tiền nhóm, mục Quỹ chung "${fund.title}" để xem lại trước khi lưu.`, suggestions: [] };
  }
  return { kind: 'record', fund, memberId: member.id, amount };
}

/** Ghi một lần góp (route và trợ lý dùng chung). Phần bạn tự góp là khoản chi của bạn, ghi vào ngân sách cá nhân. */
export async function recordFundContribution(
  repo: Repo,
  userId: string,
  fundId: string,
  memberId: string,
  amount: number,
  date: string,
  maxEntries: number,
): Promise<FundRow> {
  const f0 = await repo.funds.getFund(userId, fundId);
  if (!f0) throw new Error('fund_not_found');
  if (f0.closedAt) throw new Error('fund_closed');
  const member = f0.members.find((m) => m.id === memberId);
  if (!member) throw new Error('member_not_found');
  const tx = member.isMe
    ? await repo.addTransaction({ userId, amount, category: f0.category, merchant: null, date, description: `Góp quỹ ${f0.title}`, isIncome: false, createdAt: new Date().toISOString() })
    : null;
  try {
    const out = await updateFundWithRetry(repo, userId, f0.id, (f) => {
      if (f.entries.length >= maxEntries) throw new Error('fund_full');
      return { entries: [...f.entries, newEntry({ kind: 'contribution', memberId: member.id, amount, description: `${member.isMe ? 'Bạn' : member.name} góp`, date, txId: tx?.id ?? null, source: 'manual' })] };
    });
    if (!out) throw new Error('fund_not_found');
    return out;
  } catch (e) {
    if (tx) await repo.deleteTransaction(userId, tx.id);
    throw e;
  }
}

/** Câu xác nhận sau khi ghi lần góp từ chat. */
export function fundContributionReply(f: FundRow, memberId: string, amount: number): { reply: string; amounts: number[] } {
  const v = fundView(f);
  const m = f.members.find((x) => x.id === memberId)!;
  const owing = v.members.filter((x) => x.owed > 0);
  const who = owing.length ? ` Còn thiếu: ${owing.map((x) => `${x.is_me ? 'bạn' : x.name} ${formatVND(x.owed)}`).join(', ')}.` : v.pledged > 0 ? ' Mọi người đã góp đủ.' : '';
  return {
    reply:
      `Đã ghi ${m.isMe ? 'bạn' : m.name} góp ${formatVND(amount)} vào quỹ "${v.title}", quỹ giờ có ${formatVND(v.balance)}.` +
      (m.isMe ? ' Phần bạn góp đã ghi thành khoản chi của bạn.' : ' Lần góp của người khác không tính vào ngân sách của bạn.') +
      who +
      ' Ghi nhầm thì xoá ở Chia tiền nhóm, mục Quỹ chung.',
    amounts: [amount, v.balance, ...owing.map((x) => x.owed)],
  };
}
