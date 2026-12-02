import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  applyTxEdits,
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  DEFAULT_CATEGORY_KEYS,
  formatVND,
  isDefaultCategory,
  txImpact,
  type BudgetAlert,
  type CategoryKey,
  type TxChangeCategory,
  type TxChangeEdit,
  type TxChangeItem,
  type TxChangeKind,
  type TxChangeProposal,
} from '@app/shared';
import { buildFinanceContext, type FinanceContext } from '../chat/context';
import type { Repo, TransactionRow } from '../data/types';
import type { LlmGateway } from '../llm/gateway';
import { extractMoneyAmounts } from '../lib/money';
import { normalizeVN } from '../lib/text';
import { addDays, cycleOf, todayVN } from '../lib/time';
import { raiseAlerts } from './alerts';
import { categoriesIn } from './budgetChange';
import { parseCapture, parseDate, type CaptureEnv } from './capture';

/**
 * Ghi, sửa, xoá khoản chi ngay trong chat, cùng cách làm với đổi ngân sách (services/budgetChange.ts):
 * 1. planCapture / planTxEdit: code đọc câu và soạn bản xem trước, chưa ghi gì. Số tiền lấy từ chính câu người dùng
 *    (parseCapture: bộ tách tất định trước, LLM chỉ khi thiếu và mọi số LLM trả phải có trong câu gốc).
 * 2. sealTx: mã đề xuất là token ký HMAC (user, hạn 15 phút, nội dung), không lưu ở máy chủ nên chạy được trên serverless.
 * 3. applyTxChange: chỉ chạy khi người dùng bấm Lưu / Xác nhận hoặc trả lời "đồng ý". Ghi mới thì chiếm khoá chống ghi
 *    trùng theo mã đề xuất (bấm hai lần chỉ ghi một lần); sửa/xoá thì kiểm lại khoản chi chưa đổi từ lúc đề xuất.
 */

export const TX_PROPOSAL_TTL_MS = 15 * 60 * 1000;
export const TX_PREFIX = 'tx.';
const HISTORY_DAYS = 120;
const MAX_AMOUNT = 1_000_000_000;

/** Lỗi nói được với người dùng (câu tiếng Việt). */
export class TxChangeError extends Error {}

export type TxStaleReason = 'already' | 'period' | 'changed';
/** Đề xuất mất hiệu lực: đã lưu rồi, kỳ đã sang, hoặc khoản chi đã đổi / bị xoá ở nơi khác. */
export class StaleTxError extends Error {
  constructor(readonly reason: TxStaleReason) {
    super(reason);
  }
}

export const TX_EXPIRED_REPLY = 'Thẻ này đã hết hạn (sau 15 phút). Bạn nhắn lại khoản chi, mình soạn lại nhé.';
export const TX_STALE_REPLY: Record<TxStaleReason, string> = {
  already: 'Các khoản này đã được lưu rồi, mình không ghi thêm lần nữa.',
  period: 'Kỳ ngân sách đã sang kỳ mới nên mình chưa làm. Bạn nhắn lại, mình soạn theo tháng này nhé.',
  changed: 'Khoản chi này vừa được sửa hoặc xoá ở nơi khác nên mình chưa làm. Bạn nhắn lại, mình xem theo số mới nhất nhé.',
};
export const txCancelledReply = (kind: TxChangeKind) => (kind === 'add' ? 'Đã huỷ, mình chưa ghi khoản nào.' : 'Đã huỷ, khoản chi giữ nguyên.');

export const CAPTURE_HINT = 'Bạn nhắn số tiền và món đã chi nhé, ví dụ "cà phê 45k sáng nay, grab 30k". Mình soạn sẵn để bạn xem lại rồi bấm Lưu.';
export const TX_EDIT_HINT =
  'Bạn nói rõ khoản nào và muốn sửa gì nhé, ví dụ "xoá khoản vừa rồi", "sửa khoản cà phê thành 40k" hoặc "đổi khoản vừa rồi sang Di chuyển". Mình cho xem trước rồi bạn xác nhận.';

export interface TxPlan {
  reply: string;
  /** Bản xem trước (id rỗng, sealTx điền); null khi không có gì để ghi (câu trả lời giải thích vì sao). */
  proposal: TxChangeProposal | null;
}

// ───────── Danh mục và câu chữ ─────────

/** Danh mục ghi được: 6 mặc định cộng danh mục tự tạo của kỳ này, kèm hạn mức và đã chi. */
export function cardCategories(ctx: FinanceContext): TxChangeCategory[] {
  const out: TxChangeCategory[] = DEFAULT_CATEGORY_KEYS.map((key) => {
    const c = ctx.categories.find((x) => x.key === key);
    return { key, label: c?.label ?? CATEGORY_LABELS[key], icon: c?.icon ?? CATEGORY_ICONS[key], limit: c?.limit ?? null, spent: c?.spent ?? 0 };
  });
  // Danh mục đã xoá khỏi ngân sách nhưng còn khoản chi thì có nhãn là chính key: không đưa vào lựa chọn.
  for (const c of ctx.categories) if (!isDefaultCategory(c.key) && c.label !== c.key) out.push({ key: c.key, label: c.label, icon: c.icon ?? 'tag', limit: c.limit, spent: c.spent });
  return out;
}

const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
function dayWord(date: string, today: string): string {
  if (date === today) return 'hôm nay';
  if (date === addDays(today, -1)) return 'hôm qua';
  return `ngày ${dm(date)}`;
}

/** "Ăn uống còn 155.000đ" / "Ăn uống sẽ vượt 35.000đ"; bỏ qua danh mục chưa đặt hạn mức. Tối đa 3 danh mục. */
function effectSentence(
  p: Pick<TxChangeProposal, 'categories'>,
  removed: TxChangeItem[],
  added: TxChangeItem[],
  phase: TxChangeKind | 'done',
): string {
  const impact = txImpact(p.categories, removed, added).filter((i) => i.remainingAfter !== null).slice(0, 3);
  if (!impact.length) return '';
  const ok = impact.filter((i) => i.remainingAfter! >= 0).map((i) => `${i.label} còn ${formatVND(i.remainingAfter!)}`);
  const over = impact.filter((i) => i.remainingAfter! < 0);
  const lead = { add: 'Sau khi lưu,', edit: 'Sau khi sửa,', delete: 'Sau khi xoá,', done: 'Giờ' }[phase];
  const parts: string[] = [];
  if (ok.length) parts.push(`${lead} ${ok.join(', ')}.`);
  for (const o of over) {
    const x = formatVND(-o.remainingAfter!);
    parts.push(
      phase === 'done'
        ? `${o.label} đã vượt ${x}. Muốn bù từ mục chi còn dư thì bạn nhắn "bù ${x} cho ${o.label.toLowerCase()}" nhé.`
        : phase === 'add'
          ? `Lưu xong ${o.label} sẽ vượt ${x}.`
          : `${lead} ${o.label} sẽ vượt ${x}.`,
    );
  }
  return parts.join(' ');
}

/** Món đồ từ 1 triệu làm mục chi vượt ngân sách: một câu gợi ý trả góp (minh hoạ, chưa tính phí), #14 mục 3. */
export const INSTALLMENT_HINT_MIN = 1_000_000;
function installmentHint(p: Pick<TxChangeProposal, 'categories' | 'items'>): string {
  if (p.items.length !== 1) return '';
  const it = p.items[0]!;
  if (it.amount < INSTALLMENT_HINT_MIN || it.category === 'food' || it.category === 'bills') return '';
  const after = txImpact(p.categories, [], p.items).find((i) => i.key === it.category)?.remainingAfter;
  if (after === null || after === undefined || after >= 0) return '';
  const each = Math.floor(it.amount / 3 / 1000) * 1000;
  return `Nếu muốn giữ tháng này không vượt, trả góp 3 tháng thì mỗi kỳ khoảng ${formatVND(each)} (minh hoạ, chưa tính phí); bạn hỏi "trả góp ${formatVND(it.amount)} 3 tháng thì sao" để mình tính kỹ.`;
}

const quoted = (s: string) => `"${s.length > 40 ? `${s.slice(0, 40)}…` : s}"`;

function proposalReply(p: TxChangeProposal, today: string): string {
  const cur = p.items[0]!;
  if (p.kind === 'add') {
    const total = p.items.reduce((s, i) => s + i.amount, 0);
    const head =
      p.items.length === 1
        ? `Mình ghi ${formatVND(cur.amount)} ${named(cur.description)}vào ${cur.label}, ${dayWord(cur.date, today)}.`
        : `Mình tách được ${p.items.length} khoản, tổng ${formatVND(total)}.`;
    return [head, effectSentence(p, [], p.items, 'add'), installmentHint(p), ...p.notes, 'Bạn xem lại rồi bấm Lưu (hoặc trả lời "đồng ý") nhé.'].filter(Boolean).join(' ');
  }
  const when = dayWord(cur.date, today);
  if (p.kind === 'delete') {
    return [
      `Mình sẽ xoá khoản ${quoted(cur.description)} ${formatVND(cur.amount)} ${when} (${cur.label}).`,
      effectSentence(p, [cur], [], 'delete'),
      ...p.notes,
      'Bạn bấm Xoá (hoặc trả lời "đồng ý") nhé.',
    ]
      .filter(Boolean)
      .join(' ');
  }
  const after = p.after!;
  const what = [
    after.amount !== cur.amount ? `số tiền ${formatVND(cur.amount)} → ${formatVND(after.amount)}` : '',
    after.category !== cur.category ? `mục chi ${cur.label} → ${after.label}` : '',
    after.date !== cur.date ? `ngày ${dm(cur.date)} → ${dm(after.date)}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return [`Mình sẽ sửa khoản ${quoted(cur.description)} ${when}: ${what}.`, effectSentence(p, [cur], [after], 'edit'), ...p.notes, 'Bạn bấm Xác nhận (hoặc trả lời "đồng ý") nhé.']
    .filter(Boolean)
    .join(' ');
}

const expiresAt = (now: Date) => new Date(now.getTime() + TX_PROPOSAL_TTL_MS).toISOString();

// ───────── Ghi khoản mới ─────────

/** Bỏ phần lệnh ("ghi giúp mình", "thêm khoản chi", "nhé") để mô tả khoản chi chỉ còn món đã chi. */
export function stripCaptureCommand(text: string): string {
  return text
    .replace(
      /^\s*(?:(?:hãy|hay|bạn|ban|trợ lý|tro ly|ví|vi|cho mình|cho minh|giúp mình|giup minh|mình muốn|minh muon|tôi muốn|toi muon)\s+)*(?:ghi lại|ghi lai|ghi|thêm|them|lưu|luu|nhập|nhap)(?:\s+(?:giúp|giup|giùm|gium|hộ|ho|cho|dùm|dum))?(?:\s+(?:mình|minh|tôi|toi|em))?(?:\s+(?:một|mot|các|cac|mấy|may))?(?:\s+(?:khoản chi|khoan chi|khoản|khoan|giao dịch|giao dich|chi tiêu|chi tieu))?(?:\s+(?:là|la|sau))?\s*:?\s*/iu,
      '',
    )
    // Lệnh ghi ở cuối câu ("tiền nhà 3tr ghi luôn", "…, ghi giúp kỳ này")
    .replace(/[,\s]+(?:ghi|lưu|luu|nhập|nhap)(?:\s+(?:lại|lai|giúp|giup|giùm|gium|dùm|dum|luôn|luon|vào|vao|kỳ này|ky nay|tháng này|thang nay|khoản này|cái này|mình|minh|nhé|nhe|nha|đi|di))*\s*[.!]*\s*$/iu, '')
    .replace(/(?:\s+(?:giúp mình|giup minh|giùm mình|gium minh|giúp|giup|giùm|gium|nhé|nhe|nha|nhá|với|voi|ạ))+\s*[.!]*\s*$/iu, '')
    .trim();
}

/** "Vừa ăn phở" → "Ăn phở": bỏ từ đệm ở đầu mô tả. */
const DESC_FILLER = new Set(['an', 'uong', 'xai', 'vua', 'moi', 'di', 'minh', 'toi', 'em', 'da', 'tien']);
const HAS_MARK = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

/**
 * Mô tả chỉ nhắc lại danh mục ("an 50k" → "An", "tien nha 1tr5" → "Tien nha", "uống cafe 45k") thì bỏ, để thẻ ghi
 * "Ăn uống 50.000đ" thay vì một chữ gõ không dấu (QC 01/12 bắt bẻ, AG-026/029/038). Giữ mô tả có thông tin riêng ("Ăn phở").
 */
export function genericDescription(desc: string, _category?: string): boolean {
  const words = desc.trim().split(/\s+/).filter(Boolean);
  const rest = words.filter((w) => !DESC_FILLER.has(normalizeVN(w)));
  if (rest.length === 0) return true;
  if (rest.some((w) => HAS_MARK.test(w))) return false;
  // Chỉ những chữ chung chung, không mang tên nơi hay món (giữ "Grab", "Highlands")
  return GENERIC.has(normalizeVN(rest.join(' '))) || GENERIC.has(normalizeVN(words.join(' ')));
}
const GENERIC = new Set(['cafe', 'ca phe', 'coffee', 'an uong', 'tien an', 'an sang', 'an trua', 'an toi', 'tien nha', 'thue nha', 'tien phong', 'tien tro', 'tien dien', 'tien nuoc', 'dien', 'nuoc', 'dien nuoc', 'xang', 'do xang', 'mua sam', 'mua do', 'giai tri', 'hoa don', 'khac', 'nha']);

/** Mô tả để nói trong câu trả lời: rỗng (chỉ là tên danh mục) thì không nhắc. */
const named = (s: string) => (s ? `${quoted(s)} ` : '');

function tidyDescription(s: string): string {
  const t = s.replace(/^(?:(?:mình|minh|tôi|toi|em|vừa|vua|mới|moi|đã|da|có|co|thì|thi)\s+)+/iu, '').trim();
  return t ? t[0]!.toLocaleUpperCase('vi') + t.slice(1) : s;
}

/** Soạn bản xem trước cho câu kể khoản chi. Không ghi gì. */
export async function planCapture(repo: Repo, userId: string, ctx: FinanceContext, message: string, llm?: LlmGateway, now = new Date()): Promise<TxPlan> {
  const categories = cardCategories(ctx);
  const text = stripCaptureCommand(message) || message;
  const env: CaptureEnv = {
    today: ctx.today,
    periodStart: ctx.periodStart,
    categories: categories.map((c) => ({ key: c.key, label: c.label })),
    history: await repo.listTransactions(userId, addDays(ctx.today, -HISTORY_DAYS), ctx.today),
    llm,
  };
  const out = await parseCapture(text, env);
  if (out.items.length === 0) return { reply: out.notes.length ? out.notes.join(' ') : CAPTURE_HINT, proposal: null };
  const proposal: TxChangeProposal = {
    id: '',
    kind: 'add',
    items: out.items.map((i) => ({ amount: i.amount, category: i.category, label: i.label, date: i.date, description: genericDescription(tidyDescription(i.description), i.category) && !i.merchant ? '' : tidyDescription(i.description), merchant: i.merchant })),
    tx_id: null,
    after: null,
    categories,
    days_left: ctx.daysLeft,
    notes: out.notes,
    expires_at: expiresAt(now),
  };
  return { reply: proposalReply(proposal, ctx.today), proposal };
}

/**
 * Thẻ ghi một khoản đang chờ Lưu, người dùng nói số khác ("sửa thành 40k", "nhầm, 45k mới đúng"): soạn lại chính thẻ đó
 * với số mới, giữ món, mục chi và ngày (QC 02/12 P0 #7: trước đây sửa nhầm một khoản đã lưu từ trước).
 */
export function amendPendingAdd(sealed: SealedTx, newAmount: number, ctx: FinanceContext, now = new Date()): TxPlan {
  const categories = cardCategories(ctx);
  const [, category, date, description, merchant] = sealed.items[0]!;
  const label = categories.find((c) => c.key === category)?.label ?? category;
  const proposal: TxChangeProposal = {
    id: '',
    kind: 'add',
    items: [{ amount: newAmount, category, label, date, description, merchant }],
    tx_id: null,
    after: null,
    categories,
    days_left: ctx.daysLeft,
    notes: [],
    expires_at: expiresAt(now),
  };
  return { reply: `Sửa rồi nhé. ${proposalReply(proposal, ctx.today)}`, proposal };
}

/** Câu sửa số của thẻ đang chờ: có đúng một số tiền và một dấu hiệu sửa/đính chính. */
const AMEND = /^(?:(?:a|a ma|ui|oi|o|u|xin loi|sorry)\s+)?(?:nham|sua|doi|chinh|thanh|khong phai|ghi|khong|quen|y la)\b|\b(?:moi dung|moi chuan|moi la dung|chu khong phai|thanh|lai thanh|nham)\b/;
export function amendAmountOf(message: string): number | null {
  const n = normalizeVN(message).replace(/[!?.,…]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!AMEND.test(n) || n.split(' ').length > 12) return null;
  const amounts = extractMoneyAmounts(n);
  if (amounts.length === 1) return amounts[0]!;
  // "à không 60": số trần 1 đến 3 chữ số khi đang sửa thẻ là nghìn đồng (QC 02/12 vòng 4)
  const bare = [...n.matchAll(/(?<![\d.,])(\d{1,3})(?![\d.,])/g)];
  return amounts.length === 0 && bare.length === 1 ? Number(bare[0]![1]) * 1000 : null;
}

/**
 * Câu kể một khoản đã chi, không phải câu hỏi: "sáng nay cà phê 45k", "vừa đổ xăng 80k", "ăn phở hết 50k".
 * Cần số tiền kèm đơn vị và một dấu hiệu đã chi (vừa/mới/đã + động từ, hết/mất/tốn + số, mốc thời gian đã qua), hoặc liệt
 * kê từ hai khoản; câu có dấu hỏi, từ để hỏi, ý định, giả định hay so sánh thì không tính. Một món kèm một số tiền trơn
 * ("ăn tối 150k") vẫn là xin gợi ý như trước. Thẻ xem trước vẫn chặn mọi trường hợp hiểu nhầm.
 */
const SPENT_MARK =
  /\b(?:lo tay|chot don|quet ma|quet qr|da dat hang|da thanh toan)\b|\b(?:vua|moi|da)\s+(?:an|uong|mua|tra|do|nap|chi|tieu|xai|dong|di|dat|goi|thanh toan|sam|mat|het|ton|bao|ghe|xem|choi|cat|sua|thue|gui|book|order|nhau|lam)\b|\b(?:het|mat|ton|tieu|xai)\s+(?:\d|khoang|tam|gan|hon|mat)|\b(?:sang nay|trua nay|chieu nay|toi nay|hom nay|hom qua|toi qua|dem qua|sang qua|trua qua|chieu qua|hom kia)\b/;
const NOT_STATEMENT =
  /\?|\b(?:gi|nao|bao nhieu|khong|ko|sao|the nao|duoc khong|co nen|nen (?:khong|an|mua|chi|tieu|lam|di)|o dau|di dau|bao gio|lam sao|kiem tra|con lai|con du|con bao|lieu|co phai|phai khong|may gio|may lan)\b|\b(?:chua|nhi|ha)$|\b(?:muon|dinh|se|tinh (?:mua|an|chi|di|tieu)|du tinh|du dinh|sap (?:mua|di|chi|an|tra|dong)|ke hoach|muc tieu|toi da|duoi|it hon|nhieu hon|tiet kiem|de danh|han muc|ngan sach|neu|gia su|gia dinh|vuot|plan|len plan|lap plan|len ke hoach|lap ke hoach|len thuc don|thuc don|goi y|tu van|giup minh|de co|de duoc|lam sao de|cach nao)\b|\bcon (?:khoang |tam |hon )?\d/;
/** "à", "hả", "ư" cuối câu là hỏi lại; "ạ" là lễ phép. Bỏ dấu thì không phân biệt được nên chỉ xét trên câu gốc. */
// Phải là một từ riêng: "mua nhà" kết thúc bằng chữ "à" nhưng không phải câu hỏi (QC 02/12 P0 #4)
const ASKING_TAIL = /(?:^|\s)(?:à|hả|ư|nhỉ)\s*[!.…]*$/iu;

/** So sánh hai mốc ("tháng trước 3tr, tháng này 4tr") là kể tình hình, không phải ghi chi. */
const COMPARE = /\b(?:so voi|so sanh|chenh|thang truoc|tuan truoc|ky truoc)\b/;

/**
 * Bộ chặn chung cho mọi đường soạn thẻ ghi chi (QC 02/12 vòng 3): câu có một số tiền nhưng không phải mình vừa chi.
 * - nhờ việc, kế hoạch, ý định, tương lai: "lên plan đi chợ 50k", "viết cho mình list", "mai mình định mua áo 400k",
 *   "cuối tuần sẽ đi xem phim", "sắp phải đóng tiền điện";
 * - hỏi đánh giá: "50k có đủ không", "trà sữa 60k có đắt không";
 * - chưa chi, không chi: "muốn mua sách nhưng chưa mua", "mình không mua cái áo nữa", "suýt nữa thì mua";
 * - tiền nhận: "mẹ vừa cho mình 500k", "bạn trả lại mình 100k", "bán áo cũ được 150k", "công ty trả tiền taxi cho mình";
 * - người khác chi: "bạn mình vừa mua iPhone", "sếp bao cả phòng".
 * Trả lý do để trả lời đúng (tiền nhận khác với câu hỏi).
 */
export type NotSpendReason = 'request' | 'question' | 'not_spent' | 'income' | 'someone_else';
const NS_REQUEST =
  /\b(plan|len plan|lap plan|ke hoach|len ke hoach|lap ke hoach|thuc don|list|danh sach|viet cho|lap cho|len cho|soan cho|tinh giup|tinh dum|goi y|tu van|de co|lam sao de|muon|dinh|du dinh|du tinh|tinh (?:mua|an|di|chi|dong|tra)|se|sap|chuan bi|can phai|phai dong|phai tra|ngay mai|sang mai|toi mai|tuan sau|thang sau|nam sau|tu gio|moi bua|moi ngay|mot thang)\b|^mai\b/;
const NS_QUESTION = /\b(du khong|co du|dat khong|co dat|re khong|co re|dat qua|nhieu hay it|nhieu khong|hop ly|on khong|duoc khong|duoc ko|dc ko|dc khong|duoc k|dc k|duoc hong|duoc hem|on ko|du ko|co nen ko|co nen|nen khong|so voi|hay la|hay\b.{1,20}\b(hon|nhi))\b/;
const NS_NOT_SPENT = /\b(chua (?:mua|an|chi|tra|dong|di|uong|dat)|khong (?:mua|an|chi|tra|dong|di|uong|dat|phai (?:dong|tra|chi|mua))|khong can (?:mua|chi|tra)|suyt|may qua|thoat|bo khong mua|huy don|thoi khong)\b/;
const NS_INCOME =
  /\b(?:vua|da|moi|tang|bieu|gui|chuyen|li xi|lixi)\s+cho (?:minh|toi|em|tao|to)\b(?!\s*(?:biet|xem|coi|hoi|nghe|y kien))|\btra\b.{0,30}\bcho (?:minh|toi|em)\b|\btra lai (?:minh|toi|em)|\btra (?:minh|toi|em)\b|\bban (?:duoc|dc|lai duoc)|\bhoan (?:tien|lai)\b|\bduoc hoan\b|\bnhan (?:duoc|dc|tien)\b|\bduoc (?:cho|tang|thuong|li xi|lixi)\b|\bli xi\b|\bluong ve\b|\btien ve\b|\bthuong tet\b|^(?:me|bo|ba me|bo me|ong|ba|co|chu|di|cau|anh|chi|ban|sep|cong ty|nguoi ta|ho)\b.{0,20}\bcho (?:minh|toi|em)\b/;
const NS_OTHER =
  /^(?:ban minh|ban toi|ban be|ban than|me|bo|ba me|bo me|sep|cong ty|nguoi yeu|vo|chong|ong|ba noi|ba ngoai|anh trai|chi gai|em trai|em gai|dong nghiep|hang xom|nguoi ta|ho|no)\b(?!.*\b(cho minh|minh chi|minh tra)\b)|(?<!\b(?:dung|khong|chang|dung co|khong can|ai)\s)\b(?:bao|khao|moi) (?:ca phong|minh|ca nhom|ca lop|ca team|ca nha)\b(?!\s+(?:tang|giam|doi|chuyen|cat|bot|lam|phai|nen|la|di|them))/;

/** Lệnh ghi rõ ở đầu câu ("ghi cà phê 30k…"): người dùng tự nói là khoản chi, chỉ chặn khi câu nói rõ là chưa chi. */
const RECORD_LEAD = /^(?:(?:hay|ban|vi|cho minh|giup minh|gium minh)\s+)*(?:ghi|ghi lai|luu|nhap|them khoan)\b/;

export function notSpendReason(message: string): NotSpendReason | null {
  const n = normalizeVN(message).replace(/[!.,…]+$/g, '').trim();
  if (RECORD_LEAD.test(n)) return NS_NOT_SPENT.test(n) ? 'not_spent' : null;
  if (NS_OTHER.test(n)) return 'someone_else';
  if (NS_INCOME.test(n) || /(?:^|\s)bán\s.{0,30}(?:được|đc|dc)(?:\s|$)/iu.test(message)) return 'income';
  if (NS_NOT_SPENT.test(n)) return 'not_spent';
  if (NS_QUESTION.test(n) || message.includes('?')) return 'question';
  if (NS_REQUEST.test(n)) return 'request';
  return null;
}

export function isSpendStatement(message: string): boolean {
  const n = normalizeVN(message).replace(/[!.,…]+$/g, '').trim();
  if (!n || n.split(' ').length > 30 || ASKING_TAIL.test(message.trim()) || NOT_STATEMENT.test(n) || COMPARE.test(n) || notSpendReason(message)) return false;
  const amounts = extractMoneyAmounts(n).length;
  // Liệt kê từ hai khoản trở lên ("grab 32k và cơm tấm 40k") là ghi chi, kể cả khi không có dấu hiệu đã chi.
  return amounts >= 2 || (amounts === 1 && SPENT_MARK.test(n));
}

// ───────── Sửa / xoá khoản đã ghi ─────────

export interface TxTarget {
  /** "khoản vừa rồi / vừa ghi / cuối": khoản ghi gần nhất. */
  latest?: boolean;
  amount?: number;
  date?: string;
  /** Vài chữ tả khoản (đã hoặc chưa bỏ dấu): so với mô tả và tên nơi chi. */
  keyword?: string;
}
export interface TxEditCommand {
  action: 'edit' | 'delete';
  target: TxTarget;
  newAmount?: number;
  newCategory?: CategoryKey;
  /** Ngày mới (YYYY-MM-DD): "sửa ngày khoản highlands hôm nay thành hôm qua". */
  newDate?: string;
}
export type ParsedTxEdit = { ok: true; cmd: TxEditCommand } | { ok: false; reply: string };

const LEAD = String.raw`^(?:(?:hay|ban|tro ly|vi|cho minh|giup minh|gium minh|minh muon|toi muon|em muon)\s+)*`;
const HELP = String.raw`(?:\s+(?:giup|gium|ho)(?:\s+(?:minh|toi|em|to))?)?`;
export const TX_EDIT_RE = new RegExp(
  `${LEAD}(xoa bo|xoa|bo|huy|sua lai|sua|chinh sua|chinh lai|chinh|doi lai|doi|cap nhat)${HELP}\\s+(?:lai\\s+)?(?:(ngay|so tien|muc chi|danh muc)\\s+(?:cua\\s+)?)?(?:cai\\s+|mot\\s+)?(?:khoan chi|khoan|giao dich)\\b(.*)$`,
);
/** Động từ ở cuối câu: "khoản 182k Highlands ngày 27/11 bị ghi nhầm, xoá giúp" (QC 02/12 vòng 2). */
export const TX_EDIT_TAIL_RE = /^(?:cai\s+)?(?:khoan chi|khoan|giao dich)\b(.*?)(?:\s*,\s*|\s+)(?:(?:bi\s+)?(?:ghi\s+)?(?:nham|sai|trung)\s*,?\s*)?(?:thi\s+|nen\s+)?(xoa bo|xoa|bo|huy)(?:\s+(?:di|giup|gium|dum|ho|luon|nhe|nha|minh|toi|em|voi))*$/;
const DATE_WORD = /\b(hom nay|hom qua|hom kia|thu (?:hai|ba|tu|nam|sau|bay|\d)|chu nhat|\d{1,2}[/-]\d{1,2})\b/;
const LATEST = /\b(?:vua roi|vua ghi|vua them|vua nhap|vua luu|vua chi|vua xong|moi ghi|moi them|moi nhap|moi luu|cuoi|cuoi cung|gan nhat|moi nhat|luc nay|ban nay|hoi nay|vua nay)\b|^\s*(?:nay|do|kia)\b/;
const FILLER =
  /\b(?:vua roi|vua ghi|vua them|vua nhap|vua luu|vua chi|vua xong|moi ghi|moi them|moi nhap|moi luu|cuoi cung|cuoi|gan nhat|moi nhat|luc nay|ban nay|hoi nay|vua nay|hom nay|hom qua|hom kia|sang nay|trua nay|chieu nay|toi nay|toi qua|dem qua|thu (?:hai|ba|tu|nam|sau|bay|\d)|chu nhat|ngay|cua|o|tai|luc|cai|mot|minh|toi|em|ban|vi|di|nhe|nha|nhi|giup|gium|dum|ho|voi|la|chi|tien|khoan|giao dich|do|kia|nay|thoi|luon|a|ah)\b|\S*\d\S*/g;

/** Chỗ tách "khoản nào" với "đổi thành gì": thành / sang / xuống / lên / bằng / qua (không phải "hôm qua"), hoặc "còn" + số. */
function splitChange(rest: string): [string, string] | null {
  const m = /\b(?:lai thanh|thanh|sang(?! (?:nay|qua|som|mai)\b)|xuong|len|bang|(?<!(?:hom|toi|dem|sang|trua|chieu) )qua)\b/.exec(rest) ?? /\bcon\b(?=\s*\d)/.exec(rest);
  return m ? [rest.slice(0, m.index), rest.slice(m.index + m[0].length)] : null;
}

/**
 * Đọc lệnh sửa/xoá khoản chi: "xoá khoản vừa rồi", "xoá giúp mình khoản 50k hôm qua", "sửa khoản cà phê thành 40k",
 * "đổi khoản vừa rồi sang di chuyển". Không đọc được thì trả câu gợi ý cách nói.
 */
export function parseTxEditCommand(message: string, ctx: FinanceContext): ParsedTxEdit {
  const n = normalizeVN(message).replace(/[!?.…]+$/g, '').trim();
  const head = TX_EDIT_RE.exec(n);
  const tail = head ? null : TX_EDIT_TAIL_RE.exec(n);
  if (!head && !tail) return { ok: false, reply: TX_EDIT_HINT };
  const verb = head ? head[1]! : tail![2]!;
  const field = head?.[2];
  const action = /^(xoa|bo|huy)/.test(verb) ? 'delete' : 'edit';
  const rest = head ? head[3]! : tail![1]!.replace(/\b(bi|ghi nham|nham|sai)\b/g, ' ');
  let targetPart = rest;
  let changePart = '';
  if (action === 'edit') {
    const split = splitChange(rest);
    if (split) [targetPart, changePart] = split;
  }
  const latest = LATEST.test(targetPart);
  const target: TxTarget = { latest };
  const targetAmounts = extractMoneyAmounts(targetPart);
  const cmd: TxEditCommand = { action, target };
  if (action === 'edit') {
    const newAmounts = extractMoneyAmounts(changePart.replace(/\b\d{1,2}[/-]\d{1,2}\b/g, ' '));
    const newDate = changePart && (field === 'ngay' || DATE_WORD.test(changePart)) ? parseDate(changePart, ctx.today) : null;
    if (newDate) cmd.newDate = newDate;
    else if (newAmounts.length === 1) cmd.newAmount = newAmounts[0]!;
    else if (changePart) {
      const cats = categoriesIn(ctx, changePart.replace(/\b(danh muc|muc|nhom|loai)\b/g, ' '));
      if (cats.length === 1) cmd.newCategory = cats[0]!;
    } else if (targetAmounts.length === 1) {
      // "sửa khoản vừa rồi 40k": không có "thành", một số tiền → số mới
      cmd.newAmount = targetAmounts.pop()!;
    }
    if (cmd.newAmount === undefined && cmd.newCategory === undefined && cmd.newDate === undefined) return { ok: false, reply: TX_EDIT_HINT };
  }
  const amountsInTarget = extractMoneyAmounts(targetPart.replace(/\b\d{1,2}[/-]\d{1,2}\b/g, ' '));
  if (amountsInTarget.length === 1) target.amount = amountsInTarget[0]!;
  if (!latest) {
    const date = parseDate(targetPart, ctx.today);
    // "nay" trơn trong "khoản này" đã tính là khoản gần nhất; chỉ lọc ngày khi có mốc rõ
    if (date && /\b(hom nay|hom qua|hom kia|sang|trua|chieu|toi|dem|thu|chu nhat|\d{1,2}[/-]\d{1,2})\b/.test(targetPart)) target.date = date;
  }
  const keyword = targetPart.replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
  if (keyword.length >= 2) target.keyword = keyword;
  return { ok: true, cmd };
}

/** Khoản chi kỳ này, mới ghi trước (lúc ghi, rồi ngày; cùng lúc thì khoản đứng sau trong danh sách là mới hơn). */
function newestFirst(txns: TransactionRow[]): TransactionRow[] {
  return txns
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (b.t.createdAt ?? '').localeCompare(a.t.createdAt ?? '') || b.t.date.localeCompare(a.t.date) || b.i - a.i)
    .map((x) => x.t);
}

const words = (s: string) => normalizeVN(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Lọc khoản chi theo mô tả lệnh; trả các khoản khớp, mới ghi trước. */
export function matchTransactions(txns: TransactionRow[], target: TxTarget, ctx: FinanceContext): TransactionRow[] {
  let list = newestFirst(txns.filter((t) => !t.isIncome && t.date >= ctx.periodStart && t.date <= ctx.today));
  if (target.amount !== undefined) list = list.filter((t) => t.amount === target.amount);
  if (target.date) list = list.filter((t) => t.date === target.date);
  if (target.keyword) {
    const kw = words(target.keyword);
    const byText = list.filter((t) => {
      const hay = new Set(words(`${t.description ?? ''} ${t.merchant ?? ''}`));
      return kw.every((w) => hay.has(w));
    });
    if (byText.length) list = byText;
    else {
      // "xoá khoản ăn uống hôm qua": chữ tả là tên danh mục
      const cats = categoriesIn(ctx, normalizeVN(target.keyword));
      list = cats.length === 1 ? list.filter((t) => t.category === cats[0]) : [];
    }
  }
  return list;
}

function itemOf(t: Pick<TransactionRow, 'amount' | 'category' | 'date' | 'description' | 'merchant'>, categories: TxChangeCategory[]): TxChangeItem {
  const c = categories.find((x) => x.key === t.category);
  const label = c?.label ?? (isDefaultCategory(t.category) ? CATEGORY_LABELS[t.category] : 'Mục chi đã xoá');
  return { amount: t.amount, category: t.category, label, date: t.date, description: t.description || t.merchant || label, merchant: t.merchant };
}

/** Soạn bản xem trước sửa/xoá. Không ghi gì. */
export async function planTxEdit(repo: Repo, userId: string, ctx: FinanceContext, cmd: TxEditCommand, now = new Date()): Promise<TxPlan> {
  const categories = cardCategories(ctx);
  const txns = await repo.listTransactions(userId, ctx.periodStart, ctx.today);
  if (!txns.some((t) => !t.isIncome)) return { reply: 'Tháng này chưa có khoản chi nào để sửa hay xoá.', proposal: null };
  const found = matchTransactions(txns, cmd.target, ctx);
  if (!found.length) {
    return { reply: 'Mình chưa thấy khoản chi nào như vậy trong tháng này. Bạn tả rõ hơn (món, số tiền, ngày) hoặc xem ở Cài đặt → "Lịch sử giao dịch" nhé.', proposal: null };
  }
  const tx = found[0]!;
  const cur = itemOf(tx, categories);
  const notes = found.length > 1 && !cmd.target.latest ? [`Có ${found.length} khoản khớp, mình chọn khoản ghi gần nhất.`] : [];
  let after: TxChangeItem | null = null;
  if (cmd.action === 'edit') {
    const amount = cmd.newAmount ?? tx.amount;
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) return { reply: `Số tiền phải từ 1đ tới ${formatVND(MAX_AMOUNT)}.`, proposal: null };
    const cat = cmd.newCategory ? categories.find((c) => c.key === cmd.newCategory) : undefined;
    if (cmd.newCategory && !cat) return { reply: `Không có mục chi này. Mục chi hiện có: ${categories.map((c) => c.label).join(', ')}.`, proposal: null };
    if (cmd.newDate && (cmd.newDate < ctx.periodStart || cmd.newDate > ctx.today)) {
      return { reply: `Mình chỉ đổi được sang một ngày trong tháng này, từ ${dm(ctx.periodStart)} tới hôm nay.`, proposal: null };
    }
    after = { ...cur, amount, ...(cat ? { category: cat.key, label: cat.label } : {}), ...(cmd.newDate ? { date: cmd.newDate } : {}) };
    if (after.amount === cur.amount && after.category === cur.category && after.date === cur.date) {
      return { reply: `Khoản ${quoted(cur.description)} đã là ${formatVND(cur.amount)} trong ${cur.label} rồi, không cần sửa.`, proposal: null };
    }
  }
  const proposal: TxChangeProposal = {
    id: '',
    kind: cmd.action,
    items: [cur],
    tx_id: tx.id,
    after,
    categories,
    days_left: ctx.daysLeft,
    notes,
    expires_at: expiresAt(now),
  };
  return { reply: proposalReply(proposal, ctx.today), proposal };
}

// ───────── Ký / mở mã đề xuất ─────────

type SealedItem = [amount: number, category: CategoryKey, date: string, description: string, merchant: string | null];
export interface SealedTx {
  nonce: string;
  kind: TxChangeKind;
  txId: string | null;
  items: SealedItem[];
  /** date thiếu ở mã cũ (trước khi sửa được ngày) = giữ ngày. */
  after: [amount: number, category: CategoryKey, date?: string] | null;
}

const sign = (secret: string, body: string) => createHmac('sha256', secret).update(`tx-change|${body}`).digest('base64url');

export const isTxProposalId = (id: string) => id.startsWith(TX_PREFIX);

/** Ký đề xuất cho đúng user này; mã tự chứa thay đổi và hạn dùng. */
export function sealTx(secret: string, userId: string, p: TxChangeProposal): TxChangeProposal {
  const payload = {
    u: userId,
    x: Math.floor(Date.parse(p.expires_at) / 1000),
    n: randomBytes(9).toString('base64url'),
    k: p.kind,
    t: p.tx_id,
    i: p.items.map((i): SealedItem => [i.amount, i.category, i.date, i.description, i.merchant]),
    a: p.after ? (p.after.date !== p.items[0]?.date ? [p.after.amount, p.after.category, p.after.date] : [p.after.amount, p.after.category]) : null,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return { ...p, id: `${TX_PREFIX}${body}.${sign(secret, body)}` };
}

/** Mở mã đề xuất: sai chữ ký, của user khác, hết hạn hoặc hỏng → null. */
export function openTx(secret: string, userId: string, id: string, now = Date.now()): SealedTx | null {
  if (!isTxProposalId(id)) return null;
  const [body, sig, extra] = id.slice(TX_PREFIX.length).split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(sign(secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u: string; x: number; n: string; k: TxChangeKind; t: string | null; i: SealedItem[]; a: SealedTx['after'] };
    if (p.u !== userId || p.x * 1000 <= now || !Array.isArray(p.i) || p.i.length === 0 || !['add', 'edit', 'delete'].includes(p.k)) return null;
    if (p.k !== 'add' && (!p.t || p.i.length !== 1)) return null;
    if (p.k === 'edit' && !p.a) return null;
    return { nonce: p.n, kind: p.k, txId: p.t, items: p.i, after: p.a };
  } catch {
    return null;
  }
}

// ───────── Ghi khi người dùng xác nhận ─────────

export interface TxApplyResult {
  reply: string;
  transactionIds: string[];
  alerts: BudgetAlert[];
  /** Phép đảo ngược đúng thay đổi vừa ghi (sealTxUndo ký thành mã hoàn tác cho nút trên thẻ). */
  undo: TxUndo;
}

const toItem = ([amount, category, date, description, merchant]: SealedItem, categories: TxChangeCategory[]): TxChangeItem => ({
  ...itemOf({ amount, category, date, description, merchant }, categories),
  description,
});

/**
 * Ghi thay đổi đã được xác nhận, trả câu báo. Ném StaleTxError khi đã lưu rồi, kỳ đã sang, hoặc khoản chi đã đổi ở nơi
 * khác; TxChangeError khi chỉnh sửa trên thẻ không hợp lệ (bỏ hết dòng).
 */
export async function applyTxChange(repo: Repo, userId: string, sealed: SealedTx, edits: TxChangeEdit[] = [], now = new Date()): Promise<TxApplyResult> {
  const ctx = await buildFinanceContext(repo, userId, now);
  const today = todayVN(now);
  const categories = cardCategories(ctx);
  const cycle = cycleOf(await repo.getPayday(userId));
  const inPeriod = (d: string) => d >= ctx.periodStart && d <= today;

  if (sealed.kind === 'add') {
    const items = applyTxEdits(
      sealed.items.map((i) => toItem(i, categories)),
      edits,
      categories,
    );
    if (items.length === 0) throw new TxChangeError('Bạn đã bỏ hết các dòng, chưa có khoản nào để lưu.');
    if (items.some((i) => !inPeriod(i.date))) throw new StaleTxError('period');
    // Mã đề xuất dùng một lần: bấm Lưu hai lần, hay vừa bấm vừa trả lời "đồng ý", chỉ ghi một lần (khoá nằm trong DB).
    const key = `chat-tx.${sealed.nonce}`;
    const claim = await repo.claimIdempotency({ userId, key, route: 'chat_tx', requestHash: createHash('sha256').update(key).digest('hex') });
    if (claim.state !== 'claimed') throw new StaleTxError('already');
    const ids: string[] = [];
    const saved: UndoRow[] = [];
    try {
      for (const i of items) {
        const tx = await repo.addTransaction({ userId, amount: i.amount, category: i.category, merchant: i.merchant, date: i.date, description: i.description || null, isIncome: false });
        ids.push(tx.id);
        saved.push(undoRowOf(tx));
      }
    } catch (err) {
      // Ghi dở thì gỡ phần đã ghi và nhả khoá, để bấm lại không bị trùng hay mất khoản.
      await Promise.allSettled(ids.map((id) => repo.deleteTransaction(userId, id)));
      await repo.releaseIdempotency(userId, key);
      throw err;
    }
    await repo.completeIdempotency(userId, key, 201, { ids });
    const alerts = await raiseAlerts(repo, userId, cycle, ctx.month, items.map((i) => i.category));
    const total = items.reduce((s, i) => s + i.amount, 0);
    const head = items.length === 1 ? `Đã lưu ${formatVND(total)} ${named(items[0]!.description)}vào ${items[0]!.label}.` : `Đã lưu ${items.length} khoản, tổng ${formatVND(total)}.`;
    return { reply: [head, effectSentence({ categories }, [], items, 'done')].filter(Boolean).join(' '), transactionIds: ids, alerts, undo: { kind: 'add', rows: saved, before: null } };
  }

  const tx = sealed.txId ? await repo.getTransaction(userId, sealed.txId) : null;
  const [amount, category, date] = sealed.items[0]!;
  if (!tx || tx.isIncome || tx.amount !== amount || tx.category !== category || tx.date !== date) throw new StaleTxError('changed');
  if (!inPeriod(tx.date)) throw new StaleTxError('period');
  const cur = itemOf(tx, categories);

  if (sealed.kind === 'delete') {
    if (!(await repo.deleteTransaction(userId, tx.id))) throw new StaleTxError('changed');
    const effect = effectSentence({ categories }, [cur], [], 'done');
    return {
      reply: [`Đã xoá khoản ${quoted(cur.description)} ${formatVND(cur.amount)}.`, effect].filter(Boolean).join(' '),
      transactionIds: [],
      alerts: [],
      undo: { kind: 'delete', rows: [undoRowOf(tx)], before: null },
    };
  }

  const [newAmount, newCategory, newDate] = sealed.after!;
  const cat = categories.find((c) => c.key === newCategory);
  if (!cat) throw new StaleTxError('changed');
  if (newDate && !inPeriod(newDate)) throw new StaleTxError('period');
  const updated = await repo.updateTransaction(userId, tx.id, { amount: newAmount, category: newCategory, ...(newDate ? { date: newDate } : {}) });
  if (!updated) throw new StaleTxError('changed');
  const after = itemOf(updated, categories);
  const alerts = await raiseAlerts(repo, userId, cycle, ctx.month, [newCategory]);
  const what = [
    newAmount !== cur.amount ? `${formatVND(cur.amount)} → ${formatVND(newAmount)}` : '',
    newCategory !== cur.category ? `${cur.label} → ${after.label}` : '',
    newDate && newDate !== cur.date ? `ngày ${dm(cur.date)} → ${dm(newDate)}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return {
    reply: [`Đã sửa khoản ${quoted(cur.description)}: ${what}.`, effectSentence({ categories }, [cur], [after], 'done')].filter(Boolean).join(' '),
    transactionIds: [tx.id],
    alerts,
    undo: { kind: 'edit', rows: [undoRowOf(updated)], before: newDate && newDate !== tx.date ? [tx.amount, tx.category, tx.date] : [tx.amount, tx.category] },
  };
}

// ───────── Hoàn tác ngay trên thẻ ─────────

/** Nút "Hoàn tác" trên thẻ đã lưu dùng được trong 30 phút (bằng hoàn tác tái phân bổ). */
export const TX_UNDO_TTL_MS = 30 * 60 * 1000;
export const TX_UNDO_PREFIX = 'txu.';
export const isTxUndoId = (id: string) => id.startsWith(TX_UNDO_PREFIX);

/** Một khoản chi như vừa ghi (add, edit) hoặc ngay trước khi xoá (delete). */
type UndoRow = [id: string, amount: number, category: CategoryKey, date: string, description: string | null, merchant: string | null];
const undoRowOf = (t: TransactionRow): UndoRow => [t.id, t.amount, t.category, t.date, t.description ?? null, t.merchant ?? null];

export interface TxUndo {
  /** Thay đổi đã ghi: add thì hoàn tác là xoá các khoản vừa ghi; delete là ghi lại khoản vừa xoá; edit là trả về số cũ. */
  kind: TxChangeKind;
  rows: UndoRow[];
  /** edit: số tiền và danh mục trước khi sửa. */
  before: [amount: number, category: CategoryKey, date?: string] | null;
}
export interface SealedTxUndo extends TxUndo {
  nonce: string;
}

export type TxUndoStaleReason = 'already' | 'changed' | 'period';
export class StaleTxUndoError extends Error {
  constructor(readonly reason: TxUndoStaleReason) {
    super(reason);
  }
}
export const TX_UNDO_EXPIRED_REPLY = 'Đã quá 30 phút nên thẻ này không hoàn tác được nữa. Bạn sửa hoặc xoá ở Lịch sử giao dịch nhé.';
export const TX_UNDO_STALE_REPLY: Record<TxUndoStaleReason, string> = {
  already: 'Thay đổi này đã được hoàn tác rồi.',
  changed: 'Khoản chi này đã được sửa hoặc xoá ở nơi khác nên mình không hoàn tác được. Bạn xem lại ở Lịch sử giao dịch nhé.',
  period: 'Đã sang tháng ngân sách mới nên mình không hoàn tác được. Bạn xem lại ở Lịch sử giao dịch nhé.',
};

const signUndo = (secret: string, body: string) => createHmac('sha256', secret).update(`tx-undo|${body}`).digest('base64url');

/** Ký mã hoàn tác cho đúng user này, hết hạn sau TX_UNDO_TTL_MS. */
export function sealTxUndo(secret: string, userId: string, undo: TxUndo, now = Date.now()): string {
  const payload = { u: userId, x: Math.floor((now + TX_UNDO_TTL_MS) / 1000), n: randomBytes(9).toString('base64url'), k: undo.kind, r: undo.rows, b: undo.before };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${TX_UNDO_PREFIX}${body}.${signUndo(secret, body)}`;
}

/** Mở mã hoàn tác: sai chữ ký, của user khác, hết hạn hoặc hỏng → null. */
export function openTxUndo(secret: string, userId: string, id: string, now = Date.now()): SealedTxUndo | null {
  if (!isTxUndoId(id)) return null;
  const [body, sig, extra] = id.slice(TX_UNDO_PREFIX.length).split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(signUndo(secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u: string; x: number; n: string; k: TxChangeKind; r: UndoRow[]; b: TxUndo['before'] };
    if (p.u !== userId || p.x * 1000 <= now || !Array.isArray(p.r) || p.r.length === 0 || !['add', 'edit', 'delete'].includes(p.k)) return null;
    if (p.k !== 'add' && p.r.length !== 1) return null;
    if (p.k === 'edit' && !p.b) return null;
    return { nonce: p.n, kind: p.k, rows: p.r, before: p.b };
  } catch {
    return null;
  }
}

/** Khoản chi còn đúng như lúc vừa ghi (chưa bị sửa / xoá ở màn Lịch sử). */
const sameAs = (t: TransactionRow | null, [, amount, category, date]: UndoRow) => !!t && !t.isIncome && t.amount === amount && t.category === category && t.date === date;

export interface TxUndoResult {
  reply: string;
  alerts: BudgetAlert[];
}

/**
 * Đảo ngược thay đổi vừa ghi từ thẻ chat. Mỗi mã hoàn tác chạy một lần (khoá trong bảng idempotency_keys); khoản chi
 * đã đổi ở nơi khác thì không đụng tới (StaleTxUndoError) để không ghi đè thao tác ở màn Lịch sử.
 */
export async function applyTxUndo(repo: Repo, userId: string, sealed: SealedTxUndo, now = new Date()): Promise<TxUndoResult> {
  const ctx = await buildFinanceContext(repo, userId, now);
  const today = todayVN(now);
  const categories = cardCategories(ctx);
  const cycle = cycleOf(await repo.getPayday(userId));
  const inPeriod = (d: string) => d >= ctx.periodStart && d <= today;
  const asItem = ([, amount, category, date, description, merchant]: UndoRow): TxChangeItem => itemOf({ amount, category, date, description, merchant }, categories);

  const key = `chat-tx-undo.${sealed.nonce}`;
  const claim = await repo.claimIdempotency({ userId, key, route: 'chat_tx_undo', requestHash: createHash('sha256').update(key).digest('hex') });
  if (claim.state !== 'claimed') throw new StaleTxUndoError('already');
  try {
    let out: TxUndoResult;
    if (sealed.kind === 'add') {
      const current = await Promise.all(sealed.rows.map((r) => repo.getTransaction(userId, r[0])));
      if (current.some((t, i) => !sameAs(t, sealed.rows[i]!))) throw new StaleTxUndoError('changed');
      for (const r of sealed.rows) await repo.deleteTransaction(userId, r[0]);
      const items = sealed.rows.map(asItem);
      const total = items.reduce((s, i) => s + i.amount, 0);
      const head = items.length === 1 ? `Đã hoàn tác, bỏ khoản ${quoted(items[0]!.description)} ${formatVND(total)}.` : `Đã hoàn tác, bỏ ${items.length} khoản vừa lưu (tổng ${formatVND(total)}).`;
      out = { reply: [head, effectSentence({ categories }, items, [], 'done')].filter(Boolean).join(' '), alerts: [] };
    } else if (sealed.kind === 'delete') {
      const row = sealed.rows[0]!;
      if (!inPeriod(row[3])) throw new StaleTxUndoError('period');
      const [, amount, category, date, description, merchant] = row;
      if (!categories.some((c) => c.key === category)) throw new StaleTxUndoError('changed');
      await repo.addTransaction({ userId, amount, category, merchant, date, description, isIncome: false });
      const item = asItem(row);
      const alerts = await raiseAlerts(repo, userId, cycle, ctx.month, [category]);
      out = { reply: [`Đã khôi phục khoản ${quoted(item.description)} ${formatVND(amount)}.`, effectSentence({ categories }, [], [item], 'done')].filter(Boolean).join(' '), alerts };
    } else {
      const row = sealed.rows[0]!;
      const tx = await repo.getTransaction(userId, row[0]);
      if (!sameAs(tx, row)) throw new StaleTxUndoError('changed');
      if (!inPeriod(tx!.date)) throw new StaleTxUndoError('period');
      const [amount, category, date] = sealed.before!;
      if (!categories.some((c) => c.key === category)) throw new StaleTxUndoError('changed');
      if (date && !inPeriod(date)) throw new StaleTxUndoError('period');
      const updated = await repo.updateTransaction(userId, tx!.id, { amount, category, ...(date ? { date } : {}) });
      if (!updated) throw new StaleTxUndoError('changed');
      const was = asItem(row);
      const back = itemOf(updated, categories);
      const alerts = await raiseAlerts(repo, userId, cycle, ctx.month, [category]);
      out = { reply: [`Đã hoàn tác, khoản ${quoted(back.description)} về lại ${formatVND(back.amount)} (${back.label}).`, effectSentence({ categories }, [was], [back], 'done')].filter(Boolean).join(' '), alerts };
    }
    await repo.completeIdempotency(userId, key, 200, { kind: sealed.kind });
    return out;
  } catch (err) {
    // Không hoàn tác được thì nhả khoá: người dùng sửa lại ở Lịch sử rồi bấm lại vẫn được báo đúng lý do.
    await repo.releaseIdempotency(userId, key);
    throw err;
  }
}
