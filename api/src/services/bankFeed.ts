import { CATEGORY_LABELS, formatVND, isDefaultCategory, isFixedCost, type BankEventSplitGuess, type BankEventView, type CategoryKey } from '@app/shared';
import type { BankEventRow } from '../data/bankFeedTypes';
import type { BankLinkRow, BudgetRow, Repo, TransactionRow } from '../data/types';
import { normalizeVN } from '../lib/text';
import { addDays, cycleOf, shortDate, todayVN } from '../lib/time';
import { bankOf } from './bankLink';
import { rngOf } from './timeline';

/**
 * Luồng ngân hàng liên kết mô phỏng cho tài khoản bản thử (Linh 02/12; biên bản 29/11 mục 5). Ngân hàng thật chỉ cho Ví
 * thấy số dư đổi sau mỗi lần đồng bộ, không có từng giao dịch hay giờ chính xác; một lần giảm có thể là vài khoản cộng lại.
 * Bản thử sinh các lần chênh số dư từ chính thói quen chi của người dùng, rồi Ví đoán mục chi bằng code (không bịa quán).
 */

/** Hai lần đồng bộ của cùng một liên kết cách nhau ít nhất ngần này. */
export const SYNC_MIN_MS = 30_000;
/** Lần đồng bộ đầu nhìn lùi ngần này. */
export const FIRST_WINDOW_MS = 6 * 60 * 60 * 1000;

const round1k = (v: number) => Math.max(1000, Math.round(v / 1000) * 1000);

/** Các lần chênh số dư cho một liên kết trong cửa sổ [from, to]: 0 đến 2 lần giảm, đôi khi tiền về. */
export function simulateBankWindow(
  link: Pick<BankLinkRow, 'id' | 'userId' | 'bankCode' | 'last4'>,
  history: TransactionRow[],
  from: string,
  to: string,
  seed: string,
  incoming: { name: string; owed: number; code: string }[] = [],
  /** Lần đồng bộ đầu sau khi liên kết: luôn có ít nhất một lần giảm để người dùng thấy ngay luồng phân loại. */
  atLeastOne = false,
): Omit<BankEventRow, 'id' | 'createdAt' | 'resolvedAt' | 'status' | 'txIds'>[] {
  const rnd = rngOf(seed);
  const pool = history.filter((t) => !t.isIncome && !isFixedCost(t.category) && t.amount >= 10_000 && t.amount <= 2_000_000);
  if (pool.length === 0) return [];
  const date = todayVN(new Date(to));
  const base = { userId: link.userId, bankLinkId: link.id, bankCode: link.bankCode, last4: link.last4, windowFrom: from, windowTo: to, date };
  const out: Omit<BankEventRow, 'id' | 'createdAt' | 'resolvedAt' | 'status' | 'txIds'>[] = [];
  const drops = Math.max(atLeastOne ? 1 : 0, rnd() < 0.25 ? 0 : rnd() < 0.7 ? 1 : 2);
  for (let i = 0; i < drops; i++) {
    // Một lần giảm: thường một khoản, đôi khi 2 đến 3 khoản gộp (ngân hàng đồng bộ thưa)
    const parts = rnd() < 0.65 ? 1 : rnd() < 0.7 ? 2 : 3;
    let amount = 0;
    for (let k = 0; k < parts; k++) amount += round1k(pool[Math.floor(rnd() * pool.length)]!.amount);
    out.push({ ...base, amount, direction: 'out', senderName: null, memo: null });
  }
  // Tiền về: người đang nợ trong chia tiền chuyển trả (khớp tự động), thỉnh thoảng
  const debtor = incoming.length > 0 && rnd() < 0.5 ? incoming[Math.floor(rnd() * incoming.length)]! : null;
  if (debtor) out.push({ ...base, amount: debtor.owed, direction: 'in', senderName: debtor.name.toUpperCase(), memo: `${debtor.code} ${debtor.code.startsWith('Q') ? 'gop quy' : 'tra tien'}` });
  return out;
}

function labelOf(key: CategoryKey, budgets: Pick<BudgetRow, 'key' | 'label'>[]): string {
  return budgets.find((b) => b.key === key)?.label ?? (isDefaultCategory(key) ? CATEGORY_LABELS[key] : key);
}

/**
 * Đoán mục chi cho một lần số dư giảm bằng lịch sử của chính người dùng:
 * - một khoản: các khoản chi có số tiền lệch không quá 8% (tối thiểu 3.000đ), mục chiếm nhiều nhất;
 * - nếu không có khoản nào gần: thử hai hoặc ba số tiền hay chi nhất cộng lại bằng số tiền giảm (lệch tối đa 2.000đ).
 */
export function guessBankEvent(
  amount: number,
  history: TransactionRow[],
  budgets: Pick<BudgetRow, 'key' | 'label'>[],
): { guess: BankEventView['guess']; parts: BankEventSplitGuess[] | null; hint: string } {
  const spend = history.filter((t) => !t.isIncome);
  const tol = Math.max(3000, amount * 0.08);
  const near = spend.filter((t) => Math.abs(t.amount - amount) <= tol);
  if (near.length > 0) {
    const count = new Map<CategoryKey, number>();
    for (const t of near) count.set(t.category, (count.get(t.category) ?? 0) + 1);
    const [key, n] = [...count.entries()].sort((a, b) => b[1] - a[1])[0]!;
    const label = labelOf(key, budgets);
    return { guess: { category: key, label, confidence: Math.round((n / near.length) * 100) / 100 }, parts: null, hint: `Giống ${n} lần chi ${label} trước đây quanh mức ${formatVND(amount)}.` };
  }
  // Số tiền hay chi: gom theo số tiền làm tròn 1.000đ, giữ mục chiếm nhiều nhất cho mỗi số
  const freq = new Map<number, Map<CategoryKey, number>>();
  for (const t of spend) {
    const a = round1k(t.amount);
    const m = freq.get(a) ?? new Map<CategoryKey, number>();
    m.set(t.category, (m.get(t.category) ?? 0) + 1);
    freq.set(a, m);
  }
  const common = [...freq.entries()]
    .map(([a, m]) => ({ amount: a, key: [...m.entries()].sort((x, y) => y[1] - x[1])[0]![0], n: [...m.values()].reduce((s, v) => s + v, 0) }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 20);
  const close = (v: number) => Math.abs(v - amount) <= 2000;
  for (let i = 0; i < common.length; i++) {
    for (let j = i; j < common.length; j++) {
      if (close(common[i]!.amount + common[j]!.amount)) return withParts([common[i]!, common[j]!]);
    }
  }
  for (let i = 0; i < common.length; i++)
    for (let j = i; j < common.length; j++)
      for (let k = j; k < common.length; k++) if (close(common[i]!.amount + common[j]!.amount + common[k]!.amount)) return withParts([common[i]!, common[j]!, common[k]!]);
  return { guess: null, parts: null, hint: 'Chưa giống khoản nào bạn hay chi, bạn chọn mục giúp mình nhé.' };

  function withParts(ps: { amount: number; key: CategoryKey }[]) {
    // Phần cuối nhận phần lệch để tổng các phần đúng bằng số tiền giảm
    const parts = ps.map((p) => ({ amount: p.amount, category: p.key, label: labelOf(p.key, budgets) }));
    const diff = amount - parts.reduce((s, p) => s + p.amount, 0);
    parts[parts.length - 1]!.amount += diff;
    return {
      guess: null,
      parts,
      hint: `Có thể gồm ${parts.length} khoản: ${parts.map((p) => `${p.label} ${formatVND(p.amount)}`).join(' và ')}.`,
    };
  }
}

export function bankEventView(e: BankEventRow, history: TransactionRow[], budgets: Pick<BudgetRow, 'key' | 'label'>[]): BankEventView {
  const g =
    e.direction === 'out'
      ? guessBankEvent(e.amount, history, budgets)
      : { guess: null, parts: null, hint: e.senderName ? `Tiền về từ ${e.senderName}${e.memo ? `, nội dung "${e.memo}"` : ''}.` : 'Tiền về tài khoản.' };
  return {
    id: e.id,
    bankCode: e.bankCode,
    bankShort: bankOf(e.bankCode)?.shortName ?? e.bankCode,
    last4: e.last4,
    amount: e.amount,
    direction: e.direction,
    window_from: e.windowFrom,
    window_to: e.windowTo,
    date: e.date,
    sender_name: e.senderName,
    memo: e.memo,
    status: e.status,
    guess: g.guess,
    maybe_parts: g.parts,
    hint: g.hint,
  };
}

// ───────── Trợ lý: "phân loại giúp mình mấy khoản ngân hàng" (#14, P-A2) ─────────

const INBOX_ASK =
  /\b(phan loai|xep|ghi)\b.{0,30}\b(khoan|giao dich|tien)\b.{0,20}\b(ngan hang|bank|chua phan loai|chua ro|so du)\b|\b(khoan|giao dich)\b.{0,15}\b(ngan hang|chua phan loai)\b|\bso du\b.{0,20}\b(giam|tru|bi tru|mat)\b/;
export const isBankInboxAsk = (message: string) => INBOX_ASK.test(normalizeVN(message));
/** Số khoản tối đa hiện trong chat; còn lại xem ở màn Khoản ngân hàng. */
const INBOX_MAX = 5;

/** Liệt kê khoản ngân hàng chưa phân loại kèm gợi ý mục chi từ lịch sử. Không ghi gì: thẻ trên web có nút ghi từng khoản. */
export async function bankInboxReply(repo: Repo, userId: string, today: string): Promise<{ reply: string; events: BankEventView[] }> {
  const links = await repo.listBankLinks(userId);
  if (links.length === 0) return { reply: 'Bạn chưa liên kết ngân hàng nào. Liên kết ở Cài đặt, mục Liên kết ngân hàng; khi số dư giảm, Ví sẽ đưa khoản đó vào đây để bạn phân loại.', events: [] };
  const pending = (await repo.bankFeed.listBankEvents(userId, 'pending')).filter((e) => e.direction === 'out');
  if (pending.length === 0) return { reply: 'Không còn khoản ngân hàng nào chưa phân loại. Lần đồng bộ sau có khoản mới thì Ví báo ở Tổng quan.', events: [] };
  const [history, payday] = await Promise.all([repo.listTransactions(userId, addDays(today, -60), today), repo.getPayday(userId)]);
  const budgets = await repo.listBudgets(userId, cycleOf(payday).of(today));
  const views = pending.slice(0, INBOX_MAX).map((e) => bankEventView(e, history, budgets));
  const total = pending.reduce((s, e) => s + e.amount, 0);
  const lines = views.map((v) => {
    const what = v.maybe_parts ? `có thể gồm ${v.maybe_parts.map((p) => `${p.label} ${formatVND(p.amount)}`).join(' và ')}` : v.guess ? `có thể là ${v.guess.label}` : 'chưa đoán được';
    return `${formatVND(v.amount)} ngày ${shortDate(v.date)} ở ${v.bankShort} •••• ${v.last4}: ${what}.`;
  });
  const more = pending.length > INBOX_MAX ? ` Còn ${pending.length - INBOX_MAX} khoản nữa ở màn Khoản ngân hàng.` : '';
  return {
    reply: `Bạn có ${pending.length} khoản chưa phân loại, tổng ${formatVND(total)}. ${lines.join(' ')}${more} Bấm "Ghi vào" trên từng thẻ nếu gợi ý đúng, hoặc chọn mục khác; chuyển khoản giữa tài khoản của bạn thì bấm "Không phải khoản chi".`,
    events: views,
  };
}
