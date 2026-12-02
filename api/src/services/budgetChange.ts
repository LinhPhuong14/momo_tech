import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  DEFAULT_CATEGORY_KEYS,
  formatVND,
  isDefaultCategory,
  isFixedCost,
  type BudgetChangeItem,
  type BudgetChangeProposal,
  type CategoryKey,
} from '@app/shared';
import type { FinanceContext } from '../chat/context';
import type { BudgetRow, Repo } from '../data/types';
import { extractMoneyAmounts } from '../lib/money';
import { percentsIn, stripPercents } from '../lib/percent';
import { normalizeVN } from '../lib/text';
import { cycleOf, todayVN, type Cycle } from '../lib/time';

/**
 * Đổi hạn mức ngân sách từ chat, hai bước:
 * 1. planBudgetChange: tính đề xuất từ số liệu hiện tại (chưa ghi gì). Trợ lý (tool hoặc bộ đọc lệnh tất định) chỉ chọn
 *    danh mục và số tiền; mọi con số hiển thị do code tính.
 * 2. sealProposal: mã đề xuất là token ký HMAC (user, kỳ, hạn, từng thay đổi) nên không cần lưu ở máy chủ và chạy được
 *    trên serverless (instance nhận nút Xác nhận có thể khác instance đã soạn đề xuất), giống phiên chờ OTP ở bankLink.
 * 3. applyBudgetChange: chỉ chạy khi người dùng xác nhận. Kiểm lại hạn mức chưa bị đổi ở nơi khác từ lúc đề xuất
 *    (so từng số `current`; vì vậy bấm lại lần hai cũng bị chặn), kỳ vẫn là kỳ hiện tại, rồi mới ghi.
 */

/** Một thay đổi: đặt hạn mức mới, hoặc cộng/trừ một khoản vào hạn mức hiện tại. */
export interface BudgetChangeInput {
  category: string;
  new_limit?: number;
  change?: number;
}

/** Lỗi nói được với người dùng (câu tiếng Việt, số đã định dạng). */
export class BudgetChangeError extends Error {}

/** Đề xuất mất hiệu lực: kỳ đã sang, hoặc hạn mức đã đổi ở nơi khác từ lúc đề xuất. */
export class StaleProposalError extends Error {}

export const PROPOSAL_TTL_MS = 15 * 60 * 1000;
export const MAX_CHANGES = 6;
/** Cùng khoảng với POST /budget (QC vòng 4). */
const MIN_LIMIT = 10_000;
const MAX_LIMIT = 1_000_000_000;

/** Cách người dùng hay gọi danh mục mặc định (đã bỏ dấu); so khớp theo nguyên từ. */
const ALIASES: Record<(typeof DEFAULT_CATEGORY_KEYS)[number], string[]> = {
  food: ['an uong', 'do an', 'an', 'an sang', 'an trua', 'an toi', 'cafe', 'ca phe'],
  transport: ['di chuyen', 'di lai', 'xang', 'xang xe', 'grab', 'xe', 'taxi', 'gui xe'],
  shopping: ['mua sam', 'shopping', 'mua do'],
  entertainment: ['giai tri', 'vui choi', 'xem phim', 'phim', 'netflix'],
  bills: ['hoa don', 'tien ich', 'hoa don tien ich', 'tien dien', 'tien nuoc', 'dien nuoc', 'internet'],
  other: ['khac', 'chi khac', 'muc khac'],
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (text: string, phrase: string) => phrase.length > 0 && new RegExp(`(^|[^a-z0-9])${escape(phrase)}([^a-z0-9]|$)`).test(text);

interface CategoryRef {
  key: CategoryKey;
  label: string;
  icon: string;
  current: number | null;
  spent: number;
}

/** Danh mục đổi được: các danh mục của kỳ này, cộng danh mục mặc định chưa đặt hạn mức. */
function candidates(ctx: FinanceContext): CategoryRef[] {
  const out: CategoryRef[] = ctx.categories.map((c) => ({
    key: c.key,
    label: c.label,
    icon: c.icon ?? (isDefaultCategory(c.key) ? CATEGORY_ICONS[c.key] : 'tag'),
    current: c.limit,
    spent: c.spent,
  }));
  for (const key of DEFAULT_CATEGORY_KEYS) {
    if (!out.some((c) => c.key === key)) out.push({ key, label: CATEGORY_LABELS[key], icon: CATEGORY_ICONS[key], current: null, spent: 0 });
  }
  return out;
}

/** Nhận key ("food"), nhãn có/không dấu ("Ăn uống"), hoặc cách gọi quen ("đồ ăn", "xăng xe"). */
export function resolveBudgetCategory(ctx: FinanceContext, input: string): CategoryRef {
  const all = candidates(ctx);
  const raw = input.trim();
  const n = normalizeVN(raw);
  const hit =
    all.find((c) => c.key === raw || normalizeVN(c.label) === n) ??
    all.find((c) => isDefaultCategory(c.key) && ALIASES[c.key].includes(n));
  if (!hit) {
    throw new BudgetChangeError(`Không có mục chi "${raw}". Mục chi hiện có: ${all.map((c) => c.label).join(', ')}.`);
  }
  return hit;
}

/** Các danh mục được nhắc trong một đoạn câu (đã bỏ dấu). Nhãn tự đặt so trước, rồi tới cách gọi quen. */
export function categoriesIn(ctx: FinanceContext, fragment: string): CategoryKey[] {
  const found = new Set<CategoryKey>();
  for (const c of candidates(ctx)) {
    const words = [normalizeVN(c.label), ...(isDefaultCategory(c.key) ? ALIASES[c.key] : [])];
    if (words.some((w) => hasWord(fragment, w))) found.add(c.key);
  }
  return [...found];
}

const perDay = (remaining: number, daysLeft: number) => (remaining > 0 ? Math.floor(remaining / Math.max(1, daysLeft) / 1000) * 1000 : 0);

function periodLabelOf(cycle: Cycle, month: string): string {
  if (cycle.payday === 1) return `tháng ${month.slice(5, 7)}/${month.slice(0, 4)}`;
  const d = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  return `kỳ ${d(cycle.start(month))} → ${d(cycle.end(month))}`;
}

/** Tính đề xuất (`id` rỗng, sealProposal điền); ném BudgetChangeError khi thay đổi không hợp lệ (câu báo dùng được ngay). */
export function planBudgetChange(ctx: FinanceContext, changes: BudgetChangeInput[], now = new Date()): BudgetChangeProposal {
  if (changes.length === 0) throw new BudgetChangeError('Chưa có thay đổi nào.');
  if (changes.length > MAX_CHANGES) throw new BudgetChangeError(`Mỗi lần đổi tối đa ${MAX_CHANGES} mục chi.`);
  const items: BudgetChangeItem[] = [];
  for (const ch of changes) {
    const c = resolveBudgetCategory(ctx, ch.category);
    if (items.some((i) => i.key === c.key)) throw new BudgetChangeError(`${c.label} bị nhắc hai lần, mỗi mục chi chỉ một thay đổi.`);
    const hasSet = ch.new_limit !== undefined && ch.new_limit !== null;
    const hasDelta = ch.change !== undefined && ch.change !== null && ch.change !== 0;
    if (hasSet === hasDelta) throw new BudgetChangeError(`Cần đúng một trong hai: ngân sách mới hoặc số tiền tăng/giảm cho ${c.label}.`);
    if (hasDelta && c.current === null && ch.change! < 0) throw new BudgetChangeError(`${c.label} chưa đặt ngân sách nên chưa giảm được.`);
    const proposed = hasSet ? ch.new_limit! : (c.current ?? 0) + ch.change!;
    if (!Number.isInteger(proposed) || proposed <= 0) {
      throw new BudgetChangeError(
        c.current !== null && hasDelta ? `Ngân sách ${c.label} hiện là ${formatVND(c.current)}, không giảm thêm ${formatVND(-ch.change!)} được.` : 'Ngân sách mới phải lớn hơn 0đ.',
      );
    }
    if (proposed > MAX_LIMIT) throw new BudgetChangeError(`Ngân sách tối đa là ${formatVND(MAX_LIMIT)}.`);
    if (proposed < MIN_LIMIT) throw new BudgetChangeError(`Ngân sách mỗi mục chi tối thiểu ${formatVND(MIN_LIMIT)}.`);
    if (proposed === c.current) continue;
    const remaining = proposed - c.spent;
    items.push({
      key: c.key,
      label: c.label,
      icon: c.icon,
      current: c.current,
      proposed,
      spent: c.spent,
      remaining_after: remaining,
      per_day_after: perDay(remaining, ctx.daysLeft),
    });
  }
  if (items.length === 0) {
    const c = resolveBudgetCategory(ctx, changes[0]!.category);
    throw new BudgetChangeError(`Ngân sách ${c.label} đã là ${formatVND(c.current ?? 0)} rồi, không cần đổi.`);
  }
  if (isTransfer(items)) checkTransferSource(ctx, items);
  const delta = items.reduce((s, i) => s + i.proposed - (i.current ?? 0), 0);
  return {
    id: '',
    month: ctx.month,
    period_label: periodLabelOf(ctx.cycle, ctx.month),
    items,
    total_current: ctx.totalLimit,
    total_proposed: ctx.totalLimit + delta,
    days_left: ctx.daysLeft,
    transfer: isTransfer(items),
    expires_at: new Date(now.getTime() + PROPOSAL_TTL_MS).toISOString(),
  };
}

/**
 * Chuyển hạn mức qua chat theo cùng quy tắc nguồn với /reallocation/apply (QC vòng 4, R4-279/281): không lấy từ chi cố
 * định, và nguồn phải còn dư đủ (sau khi chuyển, hạn mức nguồn không thấp hơn số đã chi). Sai thì báo số tối đa chuyển
 * được và gợi ý danh mục khác còn dư, thay vì tạo một đề xuất làm nguồn vượt ngay.
 */
function checkTransferSource(ctx: FinanceContext, items: BudgetChangeItem[]): void {
  const from = items.find((i) => i.proposed < (i.current ?? 0))!;
  const to = items.find((i) => i.proposed > (i.current ?? 0))!;
  const amount = from.current! - from.proposed;
  const others = () => {
    const ok = candidates(ctx)
      .filter((c) => c.key !== from.key && c.key !== to.key && !isFixedCost(c.key) && c.current !== null && c.current - c.spent >= 10_000)
      .sort((a, b) => b.current! - b.spent - (a.current! - a.spent))
      .slice(0, 2)
      .map((c) => `${c.label} (còn dư ${formatVND(c.current! - c.spent)})`);
    return ok.length ? ` Mục chi còn dư: ${ok.join(', ')}.` : '';
  };
  if (isFixedCost(from.key)) {
    throw new BudgetChangeError(`Không lấy ngân sách từ ${from.label}: đây là hóa đơn cố định nên cần giữ nguyên.${others()}`);
  }
  const free = Math.max(0, from.current! - from.spent);
  if (amount > free) {
    const over = amount - free;
    throw new BudgetChangeError(
      free > 0
        ? `${from.label} chỉ còn dư ${formatVND(free)} (đã chi ${formatVND(from.spent)} / ${formatVND(from.current!)}). Chuyển ${formatVND(amount)} sẽ làm ${from.label} vượt ${formatVND(over)} ngay. Bạn chuyển tối đa ${formatVND(free)} nhé.${others()}`
        : `${from.label} đã dùng hết ngân sách (đã chi ${formatVND(from.spent)} / ${formatVND(from.current!)}) nên không còn gì để chuyển.${others()}`,
    );
  }
}

/** Câu trợ lý nói khi đưa đề xuất (cũng là câu được đọc thành tiếng ở chế độ giọng nói). */
export function proposalReply(p: BudgetChangeProposal): string {
  const ask = 'Bạn xem bảng bên dưới rồi bấm Xác nhận (hoặc trả lời "đồng ý") để áp dụng nhé.';
  if (p.transfer) {
    const from = p.items.find((i) => i.proposed < (i.current ?? 0))!;
    const to = p.items.find((i) => i.proposed > (i.current ?? 0))!;
    return `Mình sẽ chuyển ${formatVND(from.current! - from.proposed)} ngân sách từ ${from.label} sang ${to.label}, tổng ngân sách giữ nguyên. ${ask}`;
  }
  if (p.items.length === 1) {
    const i = p.items[0]!;
    const what = i.current === null ? `đặt ngân sách ${i.label} ${p.period_label} là ${formatVND(i.proposed)}` : `đổi ngân sách ${i.label} ${p.period_label} từ ${formatVND(i.current)} ${i.proposed > i.current ? 'lên' : 'xuống'} ${formatVND(i.proposed)}`;
    const after =
      i.remaining_after < 0
        ? `Sau khi đổi, mục chi này vẫn vượt ${formatVND(-i.remaining_after)}.`
        : i.remaining_after === 0
          ? 'Sau khi đổi, mục chi này vừa hết ngân sách.'
          : p.days_left <= 1
            ? `Sau khi đổi, bạn còn ${formatVND(i.remaining_after)} cho hôm nay, ngày cuối tháng.`
            : `Sau khi đổi, bạn còn ${formatVND(i.remaining_after)}, ${formatVND(i.per_day_after)} mỗi ngày trong ${p.days_left} ngày còn lại.`;
    return `Mình sẽ ${what}. ${after} ${ask}`;
  }
  return `Mình sẽ đổi ngân sách ${p.items.length} mục chi ${p.period_label}, tổng ngân sách từ ${formatVND(p.total_current)} thành ${formatVND(p.total_proposed)}. ${ask}`;
}

export const CANCELLED_REPLY = 'Đã huỷ, ngân sách giữ nguyên như cũ.';
export const STALE_REPLY = 'Ngân sách vừa thay đổi sau khi mình đề xuất nên mình chưa áp dụng. Bạn nói lại thay đổi muốn làm, mình tính lại theo số mới nhé.';
export const EXPIRED_REPLY = 'Đề xuất này đã hết hạn (sau 15 phút). Bạn nói lại thay đổi muốn làm, mình tính lại theo số mới nhé.';

/** Phần của đề xuất cần để ghi: kỳ và từng thay đổi (hạn mức lúc đề xuất → hạn mức mới). */
export interface SealedChange {
  month: string;
  items: { key: CategoryKey; current: number | null; proposed: number }[];
}

type ChangeLike = SealedChange['items'];

/** Đúng hai danh mục đã có hạn mức, một bớt một thêm cùng số tiền: chuyển hạn mức (tổng không đổi). */
function isTransfer(items: ChangeLike): boolean {
  if (items.length !== 2 || items.some((i) => i.current === null)) return false;
  const [a, b] = items.map((i) => i.proposed - i.current!) as [number, number];
  return a + b === 0 && a !== 0;
}

const sign = (secret: string, body: string) => createHmac('sha256', secret).update(`budget-change|${body}`).digest('base64url');

/** Ký đề xuất cho đúng user này; mã tự chứa thay đổi và hạn dùng. */
export function sealProposal(secret: string, userId: string, p: BudgetChangeProposal): BudgetChangeProposal {
  const payload = {
    u: userId,
    m: p.month,
    x: Math.floor(Date.parse(p.expires_at) / 1000),
    n: randomBytes(6).toString('base64url'),
    c: p.items.map((i) => [i.key, i.current, i.proposed]),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return { ...p, id: `${body}.${sign(secret, body)}` };
}

/** Mở mã đề xuất: sai chữ ký, của user khác, hết hạn hoặc hỏng → null. */
export function openProposal(secret: string, userId: string, id: string, now = Date.now()): SealedChange | null {
  const [body, sig, extra] = id.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(sign(secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u: string; m: string; x: number; c: [CategoryKey, number | null, number][] };
    if (p.u !== userId || p.x * 1000 <= now || !Array.isArray(p.c) || p.c.length === 0) return null;
    return { month: p.m, items: p.c.map(([key, current, proposed]) => ({ key, current, proposed })) };
  } catch {
    return null;
  }
}

/**
 * Ghi thay đổi đã được xác nhận, trả câu báo. Ném StaleProposalError nếu kỳ đã sang hoặc hạn mức của một danh mục khác
 * với lúc đề xuất (đã sửa ở màn Thiết lập, tái phân bổ, hoặc đã xác nhận rồi). Chuyển giữa 2 danh mục được ghi vào lịch sử
 * tái phân bổ; danh mục hết vượt thì cảnh báo đang mở được đóng.
 */
export async function applyBudgetChange(repo: Repo, userId: string, change: SealedChange, now = new Date()): Promise<string> {
  const cycle = cycleOf(await repo.getPayday(userId));
  const today = todayVN(now);
  if (cycle.of(today) !== change.month) throw new StaleProposalError('period_changed');
  const [rows, txns] = await Promise.all([repo.listBudgets(userId, change.month), repo.listTransactions(userId, cycle.start(change.month), today)]);
  const updates: BudgetRow[] = change.items.map((i) => {
    const row = rows.find((r) => r.key === i.key);
    if ((row?.limit ?? null) !== i.current) throw new StaleProposalError('limit_changed');
    if (row) return { ...row, limit: i.proposed };
    if (!isDefaultCategory(i.key)) throw new StaleProposalError('category_missing');
    return { key: i.key, label: CATEGORY_LABELS[i.key], icon: CATEGORY_ICONS[i.key], limit: i.proposed, priority: 2 };
  });
  const spentNow = new Map<string, number>();
  for (const t of txns) if (!t.isIncome) spentNow.set(t.category, (spentNow.get(t.category) ?? 0) + t.amount);
  // Từ lúc đề xuất tới lúc xác nhận có thể đã chi thêm ở nguồn: kiểm lại để không làm nguồn vượt.
  if (isTransfer(change.items)) {
    const from = change.items.find((i) => i.proposed < i.current!)!;
    if ((spentNow.get(from.key) ?? 0) > from.proposed) throw new StaleProposalError('source_short');
  }
  await repo.upsertBudgets(userId, change.month, updates);
  if (isTransfer(change.items)) {
    const from = change.items.find((i) => i.proposed < i.current!)!;
    const to = change.items.find((i) => i.proposed > i.current!)!;
    await repo.addReallocation({ userId, month: change.month, fromCategory: from.key, toCategory: to.key, amount: from.current! - from.proposed, appliedAt: now.toISOString() });
  }
  const spent = spentNow;
  for (const i of change.items) {
    if ((spent.get(i.key) ?? 0) <= i.proposed) await repo.setAlertStatus(userId, change.month, i.key, 'resolved');
  }
  const list = updates.map((u) => `${u.label} ${formatVND(u.limit!)}`).join(', ');
  return `Xong rồi! Ngân sách ${periodLabelOf(cycle, change.month)} giờ là: ${list}.`;
}

// ───────── Đọc lệnh đổi ngân sách tất định (không cần LLM) ─────────

const LEAD = String.raw`^(?:(?:hay|ban|tro ly|vi|cho minh|giup minh|gium minh|minh muon|toi muon|em muon)\s+)*`;
const HELP = String.raw`(?:\s+(?:giup|gium|ho)(?:\s+(?:minh|toi|em|to))?)?`;
const SET_VERBS = 'dat lai|dat|doi lai|doi|sua lai|sua|chinh lai|chinh|dieu chinh|cap nhat|set';
const UP_VERBS = 'tang them|tang|nang|cong them|them';
const DOWN_VERBS = 'giam bot|giam|ha|cat giam|cat|bot|tru';

const ADJUST = new RegExp(`${LEAD}(${SET_VERBS}|${UP_VERBS}|${DOWN_VERBS})${HELP}\\s+(?:lai\\s+)?(?:ngan sach|han muc)\\b(.*)$`);
const TRANSFER = new RegExp(`${LEAD}(?:chuyen|dieu chuyen|tai phan bo|chia lai)${HELP}\\b(.*)$`);
/** "bù 150k cho ăn uống (từ giải trí)": bù là lấy từ chỗ còn dư, không phải tăng tổng (QC vòng 4, R4-290). */
const COVER = new RegExp(`${LEAD}(?:bu dap|bu them|bu vao|bu)${HELP}\\b(.*)$`);
/** "nếu/giả sử…", "…thì sao", "còn bao nhiêu": câu hỏi giả định, không phải lệnh. */
export const HYPOTHETICAL = /^(neu|gia su|gia dinh|lo nhu)\b|\bthi sao\b|\bthi the nao\b|\bcon bao nhieu\b|\bra sao\b/;
/** Đổi tổng hoặc mọi danh mục cùng lúc: để agent (hoặc màn Thiết lập) xử lý. */
const WHOLE = /\b(tong ngan sach|tong han muc|tat ca|moi danh muc|cac danh muc|toan bo)\b/;
/** Nhắc kỳ khác ("tháng sau", "tháng 12"): chat chỉ đổi kỳ hiện tại nên không tự đọc. */
const OTHER_PERIOD = /\b(thang sau|thang toi|ky sau|ky toi|nam sau|thang truoc|ky truoc)\b/;

export const SAVE_TARGET = /\b(tiet kiem|de danh|quy tiet kiem|heo dat|so tiet kiem)\b/;

/** `reply`: câu hỏi lại (vd thiếu nguồn để bù) — trả thẳng cho người dùng, không đoán thay. */
export type BudgetCommand = { ok: true; changes: BudgetChangeInput[] } | { ok: false; reply?: string };

/**
 * Đọc lệnh đổi một danh mục hoặc chuyển giữa hai danh mục, với đúng một số tiền:
 * "đặt lại ngân sách ăn uống thành 3 triệu", "tăng ngân sách giải trí thêm 200k", "giảm hạn mức mua sắm còn 1tr",
 * "chuyển 200k từ mua sắm sang ăn uống". Câu phức tạp hơn trả `{ ok: false }` để agent hiểu.
 */
export function parseBudgetCommand(message: string, ctx: FinanceContext): BudgetCommand {
  const n = normalizeVN(message).replace(/[!?.…]+$/g, '').trim();
  if (!n || HYPOTHETICAL.test(n) || WHOLE.test(n) || OTHER_PERIOD.test(n)) return { ok: false };
  const month = /\bthang (\d{1,2})\b/.exec(n);
  if (month && Number(month[1]) !== Number(ctx.month.slice(5, 7))) return { ok: false };
  const pcts = percentsIn(n);
  const amounts = extractMoneyAmounts(stripPercents(n));
  // "tăng ngân sách ăn uống thêm 10%" (QC 02/12 vòng 2): phần trăm của hạn mức hiện tại, làm tròn 1.000đ. Chỉ chiều tăng:
  // "giảm ngân sách X 20%" có hai nghĩa (hạ hạn mức hay chỉ tiêu ít lại) nên hỏi lại ở chỗ khác (Linh 02/12).
  if (pcts.length === 1 && amounts.length === 0) return percentCommand(n, pcts[0]!, ctx);
  if (amounts.length !== 1) return { ok: false };
  const amount = amounts[0]!;

  const cover = COVER.exec(n);
  if (cover) {
    const rest = cover[1]!;
    const split = /^(.*)\b(?:cho|vao)\b(.*?)(?:\btu\b(.*))?$/.exec(rest);
    if (!split) return { ok: false };
    const to = categoriesIn(ctx, split[2]!);
    if (to.length !== 1) return { ok: false };
    const from = split[3] ? categoriesIn(ctx, split[3]) : [];
    if (from.length === 1 && from[0] !== to[0]) return { ok: true, changes: [{ category: from[0]!, change: -amount }, { category: to[0]!, change: amount }] };
    return { ok: false, reply: askCoverSource(ctx, to[0]!, amount) };
  }

  const t = TRANSFER.exec(n);
  if (t) {
    const rest = t[1]!;
    const split = /^(.*)\b(?:sang|qua|vao)\b(.*)$/.exec(rest) ?? /^(.*)\bcho\b(.*)$/.exec(rest);
    if (!split) return { ok: false };
    // "chuyển 200k từ ăn uống sang tiết kiệm": Ví chưa có mục tiết kiệm, nên là bớt ngân sách mục nguồn đúng số đó
    // (QC 02/12 vòng 4: trước đây cắt Giải trí)
    if (SAVE_TARGET.test(split[2]!)) {
      const src = categoriesIn(ctx, split[1]!.replace(/\btu\b/g, ' '));
      return src.length === 1 ? { ok: true, changes: [{ category: src[0]!, change: -amount }] } : { ok: false };
    }
    const from = categoriesIn(ctx, split[1]!.replace(/\btu\b/g, ' '));
    const to = categoriesIn(ctx, split[2]!);
    if (from.length !== 1 || to.length !== 1 || from[0] === to[0]) return { ok: false };
    return { ok: true, changes: [{ category: from[0]!, change: -amount }, { category: to[0]!, change: amount }] };
  }

  const a = ADJUST.exec(n);
  if (!a) return { ok: false };
  const verb = a[1]!;
  const rest = a[2]!;
  const cats = categoriesIn(ctx, rest.replace(/\b(len|xuong|thanh|con|la|them|bot|muc)\b/g, ' '));
  if (cats.length !== 1) return { ok: false };
  const category = cats[0]!;
  // "lên/xuống/thành/còn/là X" = đặt mức mới; không có thì động từ tăng/giảm là cộng/trừ X.
  const toLevel = /\b(len|xuong|thanh|con|la|bang|o muc|muc)\s+(?:con\s+)?(?:khoang\s+)?\d/.test(rest);
  const kind = new RegExp(`^(${UP_VERBS})$`).test(verb) ? 'up' : new RegExp(`^(${DOWN_VERBS})$`).test(verb) ? 'down' : 'set';
  if (kind === 'set' || toLevel) return { ok: true, changes: [{ category, new_limit: amount }] };
  return { ok: true, changes: [{ category, change: kind === 'up' ? amount : -amount }] };
}

function percentCommand(n: string, pct: number, ctx: FinanceContext): BudgetCommand {
  const a = ADJUST.exec(stripPercents(n));
  if (!a || !new RegExp(`^(${UP_VERBS})$`).test(a[1]!) || pct <= 0 || pct > 200) return { ok: false };
  const cats = categoriesIn(ctx, a[2]!.replace(/\b(len|thanh|them|muc)\b/g, ' '));
  if (cats.length !== 1) return { ok: false };
  const current = candidates(ctx).find((c) => c.key === cats[0])?.current ?? null;
  if (current === null || current <= 0) {
    return { ok: false, reply: `Mục này chưa có ngân sách nên chưa tính được ${pct}%. Bạn nói số tiền cụ thể nhé, ví dụ "Đặt ngân sách ${(candidates(ctx).find((c) => c.key === cats[0])?.label ?? '').toLowerCase()} 1 triệu".` };
  }
  const change = Math.round((current * pct) / 100 / 1000) * 1000;
  if (change <= 0) return { ok: false };
  return { ok: true, changes: [{ category: cats[0]!, change }] };
}

/** "Bù X cho Y" chưa nói lấy từ đâu: hỏi lại, kèm các danh mục còn dư (không lấy từ chi cố định), không tự tăng tổng. */
function askCoverSource(ctx: FinanceContext, to: CategoryKey, amount: number): string {
  const target = candidates(ctx).find((c) => c.key === to)!;
  const free = candidates(ctx)
    .filter((c) => c.key !== to && !isFixedCost(c.key) && c.current !== null && c.current - c.spent >= 10_000)
    .sort((a, b) => b.current! - b.spent - (a.current! - a.spent))
    .slice(0, 3);
  if (!free.length) {
    return `Không mục chi nào còn dư để bù ${formatVND(amount)} cho ${target.label}. Nếu muốn tăng tổng ngân sách, bạn nói "Tăng ngân sách ${target.label.toLowerCase()} thêm ${formatVND(amount)}" nhé.`;
  }
  const list = free.map((c) => `${c.label} (còn dư ${formatVND(c.current! - c.spent)})`).join(', ');
  const first = free[0]!;
  return `Bạn muốn lấy ${formatVND(amount)} từ mục chi nào để bù cho ${target.label}? Còn dư: ${list}. Ví dụ: "Chuyển ${formatVND(Math.min(amount, first.current! - first.spent))} từ ${first.label.toLowerCase()} sang ${target.label.toLowerCase()}". Muốn tăng tổng ngân sách thì nói "Tăng ngân sách ${target.label.toLowerCase()} thêm ${formatVND(amount)}".`;
}

/** Lệnh đổi ngân sách chưa đọc được: gợi ý cách nói để trợ lý soạn được bản xem trước. */
export const BUDGET_COMMAND_HINT =
  'Mình đổi được ngân sách tháng này ngay trong chat. Bạn nói rõ mục chi và số tiền nhé, ví dụ "Đặt ngân sách ăn uống 3 triệu", "Tăng ngân sách giải trí thêm 200k" hoặc "Chuyển 200k từ mua sắm sang ăn uống". Mình cho xem trước, bạn xác nhận rồi mới áp dụng. Kỳ sau hay mục dự phòng thì bạn sửa ở Cài đặt → "Ngân sách tháng này".';

// ───────── Trả lời xác nhận bằng lời ─────────

const TAIL = String.raw`(?:\s+(?:luon|di|nhe|nha|nhe ban|roi|a|vay|thoi|giup minh|gium minh|giup|gium|dum|ban|vi|doi|ap dung|cap nhat|dong y|xac nhan|ok|nao|luu|luu lai|ghi|ghi lai|xoa|sua|di nao))*`;
// "lưu", "ghi" là tên nút trên thẻ ghi chi: trả lời bằng chữ trên nút phải được hiểu là đồng ý (QC 02/12 P0 #2)
const YES = new RegExp(`^(?:ok|oke|okay|okie|oki|yes|uh|uk|u|um|co|chot|dong y|xac nhan|duoc|dc|dung roi|dung vay|ap dung|lam|doi|cap nhat|chuan|chuan roi|tot|luu|luu lai|ghi|ghi lai|xoa|xoa di|sua|sua di)${TAIL}$`);
const NO_TAIL = String.raw`(?:\s+(?:luon|di|nhe|nha|roi|a|vay|thoi|khoi|can|nua|da|ban|vi|doi|huy|bo|ap dung))*`;
const NO = new RegExp(`^(?:khong|ko|k|thoi|huy|huy bo|bo qua|de sau|khoan|cancel|no|khoi|khong can|khong doi)${NO_TAIL}$`);

/** "đồng ý", "ok đổi đi", "ừ" → yes; "thôi", "huỷ", "không cần" → no; câu khác → null (xử lý như tin bình thường). */
export function confirmationOf(message: string): 'yes' | 'no' | null {
  // "mà thôi bỏ đi", "vậy thôi khỏi": bỏ tiếng đệm đầu câu (QC 02/12 vòng 4)
  const n = normalizeVN(message).replace(/[!?.,…~]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:ma|vay|thi|a|u|o|um|uhm)\s+)+/, '');
  if (!n || n.split(' ').length > 6) return null;
  if (NO.test(n)) return 'no';
  if (YES.test(n)) return 'yes';
  return null;
}
