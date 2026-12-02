import { formatVND, type InstallmentView } from '@app/shared';
import type { BudgetRow, Repo } from '../data/types';
import type { InstallmentRow } from '../data/installmentTypes';
import { addMonths, previousMonth, type Cycle } from '../lib/time';

/** Số kỳ trả góp hay gặp; câu hỏi không nêu số kỳ thì so sánh cả ba. */
export const INSTALLMENT_OPTIONS = [3, 6, 12] as const;
export const MIN_MONTHS = 2;
export const MAX_MONTHS = 24;

export interface InstallmentPayment {
  /** Kỳ thứ mấy (1-based). */
  index: number;
  /** Ngày trả: ngày đầu của kỳ ngân sách đó (theo ngày lương). */
  due: string;
  amount: number;
}

/**
 * Lịch trả góp chia đều, chưa tính phí: kỳ đầu là đầu kỳ ngân sách sau kỳ chứa ngày mua, mỗi kỳ sau cách một kỳ ngân sách.
 * Mỗi kỳ làm tròn xuống 1.000đ, phần lẻ dồn vào kỳ đầu để tổng đúng bằng giá mua.
 */
export function installmentSchedule(total: number, months: number, purchaseDate: string, cycle: Cycle): InstallmentPayment[] {
  if (!Number.isInteger(total) || total <= 0) throw new RangeError('total must be a positive integer');
  if (!Number.isInteger(months) || months < MIN_MONTHS || months > MAX_MONTHS) throw new RangeError('months out of range');
  if (total < months * 1000) throw new RangeError('total too small for this many months');
  const each = Math.floor(total / months / 1000) * 1000;
  const first = total - each * (months - 1);
  const startKey = cycle.of(purchaseDate);
  return Array.from({ length: months }, (_, i) => ({
    index: i + 1,
    due: cycle.start(addMonths(startKey, i + 1)),
    amount: i === 0 ? first : each,
  }));
}

// ───────── Trả góp đã lưu (#14 mục 3): ghi từng kỳ thành Hóa đơn, trừ vào ngân sách tháng đó ─────────


/** Ngân sách mục còn lại không xuống dưới mức này khi nhường cho kỳ trả góp (giống mức tối thiểu khi lưu ngân sách). */
const LIMIT_FLOOR = 10_000;

export const scheduleOf = (row: InstallmentRow, cycle: Cycle) => installmentSchedule(row.total, row.months, row.purchaseDate, cycle);

/** Kỳ còn hiệu lực: khoản đã huỷ chỉ giữ các kỳ đã ghi. */
const liveCount = (row: InstallmentRow) => (row.canceledAt ? row.paidCount : row.months);

/** Tổng phải trả trong kỳ ngân sách `month` từ mọi khoản trả góp (tính lại từ lịch, không lưu). */
export function installmentDueIn(rows: InstallmentRow[], cycle: Cycle, month: string): number {
  let sum = 0;
  for (const r of rows) for (const p of scheduleOf(r, cycle)) if (p.index <= liveCount(r) && cycle.of(p.due) === month) sum += p.amount;
  return sum;
}

export function installmentView(row: InstallmentRow, cycle: Cycle, today: string): InstallmentView {
  const plan = scheduleOf(row, cycle);
  const live = liveCount(row);
  const payments = plan.map((p) => ({
    index: p.index,
    due: p.due,
    amount: p.amount,
    status: p.index <= row.paidCount ? ('paid' as const) : p.index <= live ? ('upcoming' as const) : ('canceled' as const),
  }));
  const paid = payments.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0);
  const next = payments.find((p) => p.status === 'upcoming') ?? null;
  return {
    id: row.id,
    title: row.title,
    total: row.total,
    months: row.months,
    category: row.category,
    purchase_date: row.purchaseDate,
    created_at: row.createdAt,
    canceled: row.canceledAt !== null,
    payments,
    paid,
    remaining: payments.filter((p) => p.status === 'upcoming').reduce((s, p) => s + p.amount, 0),
    next: next ? { index: next.index, due: next.due, amount: next.amount, days_until: Math.max(0, Math.round((Date.parse(next.due) - Date.parse(today)) / 86_400_000)) } : null,
  };
}

/**
 * Chuyển `delta` vào Hóa đơn, lấy từ các mục chi linh hoạt theo tỉ lệ ngân sách (delta âm thì trả lại theo tỉ lệ).
 * Không mục nào xuống dưới LIMIT_FLOOR; lấy không đủ thì Hóa đơn chỉ nhận phần lấy được. Trả bản mới, không sửa `rows`.
 */
export function moveIntoBills(rows: BudgetRow[], delta: number): { rows: BudgetRow[]; moved: number; takes: Record<string, number> } {
  const out = rows.map((r) => ({ ...r }));
  const takes: Record<string, number> = {};
  const billsRow = out.find((r) => r.key === 'bills');
  // Trả lại không quá phần Hóa đơn đang có (trước đây Hóa đơn thành null, các mục linh hoạt được cộng dư)
  if (delta < 0) delta = -Math.min(-delta, billsRow?.limit ?? 0);
  if (delta === 0) return { rows: out, moved: 0, takes };
  const flex = out.filter((r) => r.key !== 'bills' && (r.limit ?? 0) > 0);
  const sum = flex.reduce((s, r) => s + r.limit!, 0);
  if (sum === 0) return { rows: out, moved: 0, takes };
  let moved = 0;
  const shares = flex.map((r) => Math.floor((Math.abs(delta) * r.limit!) / sum / 1000) * 1000);
  // Phần lẻ sau khi làm tròn vào mục lớn nhất
  const biggest = flex.indexOf(flex.reduce((a, b) => (b.limit! > a.limit! ? b : a)));
  shares[biggest]! += Math.abs(delta) - shares.reduce((s, x) => s + x, 0);
  flex.forEach((r, i) => {
    const take = delta > 0 ? Math.min(shares[i]!, Math.max(0, r.limit! - LIMIT_FLOOR)) : -shares[i]!;
    r.limit = r.limit! - take;
    moved += take;
    if (take !== 0) takes[r.key] = take;
  });
  if (billsRow) billsRow.limit = Math.max(0, (billsRow.limit ?? 0) + moved) || null;
  return { rows: out, moved, takes };
}

/**
 * Trả lại đúng phần đã lấy của từng mục (`takes` lưu lúc chuyển), trừ khỏi Hóa đơn. Hóa đơn đã bị người dùng hạ thấp hơn
 * phần cần trả thì chỉ trả tới mức Hóa đơn còn, chia theo tỉ lệ phần đã lấy.
 */
export function returnFromBills(rows: BudgetRow[], takes: Record<string, number>): BudgetRow[] {
  const out = rows.map((r) => ({ ...r }));
  const bills = out.find((r) => r.key === 'bills');
  const entries = Object.entries(takes).filter(([k, v]) => v > 0 && out.some((r) => r.key === k && r.key !== 'bills'));
  const sum = entries.reduce((s, [, v]) => s + v, 0);
  const give = Math.min(sum, bills?.limit ?? 0);
  if (give <= 0) return out;
  let left = give;
  entries.forEach(([k, v], i) => {
    const part = i === entries.length - 1 ? left : Math.min(left, Math.floor((give * v) / sum / 1000) * 1000);
    const r = out.find((x) => x.key === k)!;
    r.limit = (r.limit ?? 0) + part;
    left -= part;
  });
  bills!.limit = bills!.limit! - give || null;
  return out;
}

/** Câu giải thích cho tháng có kỳ trả góp. */
export function installmentNote(amount: number): string | null {
  return amount > 0 ? `Ngân sách các mục chi linh hoạt tháng này giảm ${formatVND(amount)} vì kỳ trả góp, đã chuyển sang Hóa đơn.` : null;
}

/**
 * Ngân sách điền sẵn cho tháng chưa lưu: chép tháng trước rồi chỉnh theo chênh lệch kỳ trả góp giữa hai tháng
 * (tháng trước đã chứa kỳ của nó, nên chỉ chuyển phần chênh; hết trả góp thì trả lại cho các mục linh hoạt).
 */
export function prefillWithInstallments(prevRows: BudgetRow[], rows: InstallmentRow[], cycle: Cycle, month: string) {
  const now = installmentDueIn(rows, cycle, month);
  const before = installmentDueIn(rows, cycle, previousMonth(month));
  return { rows: moveIntoBills(prevRows, now - before).rows, due: now };
}

/**
 * Với các tháng đã lưu ngân sách mà có kỳ của khoản này: chuyển (sign 1, ghi lại phần chuyển được của từng mục) hoặc trả
 * lại (sign -1, khi huỷ) đúng phần đã chuyển. Tháng lưu sau khi điền sẵn (không có ghi chép) thì trả theo tỉ lệ, không quá
 * phần Hóa đơn đang có.
 */
export async function applyToSavedBudgets(repo: Repo, row: InstallmentRow, cycle: Cycle, sign: 1 | -1, fromIndex = 1): Promise<void> {
  const moves = structuredClone(row.budgetMoves ?? {});
  for (const p of scheduleOf(row, cycle)) {
    if (p.index < fromIndex) continue;
    const month = cycle.of(p.due);
    const saved = await repo.listBudgets(row.userId, month);
    if (saved.length === 0) continue;
    if (sign > 0) {
      const m = moveIntoBills(saved, p.amount);
      await repo.upsertBudgets(row.userId, month, m.rows);
      moves[month] = m.takes;
    } else {
      const rows = moves[month] ? returnFromBills(saved, moves[month]!) : moveIntoBills(saved, -p.amount).rows;
      await repo.upsertBudgets(row.userId, month, rows);
      delete moves[month];
    }
  }
  await repo.installments.setInstallmentBudgetMoves(row.userId, row.id, moves);
}

/**
 * Ghi các kỳ đã đến hạn thành khoản Hóa đơn "Trả góp <tên> kỳ i/n" vào đúng ngày đầu kỳ. Gọi lúc đọc (không cron); đổi
 * `paidCount` có điều kiện trước khi ghi nên request song song không ghi trùng. Trả số kỳ vừa ghi.
 */
export async function ensureInstallmentsDue(repo: Repo, userId: string, cycle: Cycle, today: string): Promise<number> {
  let added = 0;
  for (const row of await repo.installments.listInstallments(userId)) {
    if (row.canceledAt) continue;
    const due = scheduleOf(row, cycle).filter((p) => p.due <= today);
    if (due.length <= row.paidCount) continue;
    if (!(await repo.installments.claimInstallmentPayments(userId, row.id, row.paidCount, due.length))) continue;
    const ids = [...row.paymentTxIds];
    for (const p of due.slice(row.paidCount)) {
      const tx = await repo.addTransaction({
        userId,
        amount: p.amount,
        category: 'bills',
        merchant: row.merchant,
        date: p.due,
        description: `Trả góp ${row.title} kỳ ${p.index}/${row.months}`,
        isIncome: false,
        createdAt: new Date().toISOString(),
      });
      ids.push(tx.id);
      added += 1;
    }
    await repo.installments.setInstallmentPaymentTxIds(userId, row.id, ids);
  }
  return added;
}
