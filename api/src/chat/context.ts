import { formatVND, type CategoryKey, type Priority } from '@app/shared';
import type { Repo } from '../data/types';
import { buildCategoryViews, spentTracked } from '../services/budget';
import { cycleOf, todayVN, type Cycle } from '../lib/time';

/**
 * Ảnh chụp tài chính của user: số liệu do CODE tính, LLM chỉ diễn đạt.
 * Mọi con số LLM được phép nói ra đều phải nằm trong allowedAmounts().
 */
export interface FinanceContext {
  /** Khoá kỳ ngân sách 'YYYY-MM' (theo ngày lương; payday 1 = tháng dương lịch). */
  month: string;
  today: string; // YYYY-MM-DD
  daysLeft: number; // tính cả hôm nay, tới hết kỳ
  cycle: Cycle;
  periodStart: string;
  periodEnd: string;
  periodDays: number;
  categories: {
    key: CategoryKey;
    label: string;
    /** Tên icon của danh mục (để hiện thẻ trong chat); không gửi cho model. */
    icon?: string;
    priority: Priority;
    limit: number | null;
    spent: number;
    remaining: number | null;
    pct: number | null;
    /** remaining / daysLeft, làm tròn xuống 1.000đ; null nếu không có limit. */
    perDayLeft: number | null;
  }[];
  totalLimit: number;
  totalSpent: number;
  totalRemaining: number;
  top: { key: CategoryKey; label: string; spent: number } | null;
}

export async function buildFinanceContext(repo: Repo, userId: string, now = new Date()): Promise<FinanceContext> {
  const today = todayVN(now);
  const cycle = cycleOf(await repo.getPayday(userId));
  const month = cycle.of(today);
  const periodStart = cycle.start(month);
  const [budgets, txns] = await Promise.all([
    repo.listBudgets(userId, month),
    repo.listTransactions(userId, periodStart, today),
  ]);
  const views = buildCategoryViews(budgets, txns);
  const daysLeft = cycle.daysLeft(today);
  const categories = views.map((v) => ({
    key: v.key,
    label: v.label,
    icon: v.icon,
    priority: v.priority,
    limit: v.limit,
    spent: v.spent,
    remaining: v.remaining,
    pct: v.pct,
    perDayLeft: v.remaining === null ? null : Math.max(0, Math.floor(v.remaining / daysLeft / 1000) * 1000),
  }));
  const totalLimit = categories.reduce((s, c) => s + (c.limit ?? 0), 0);
  // Cùng cách tính với Tổng quan: chỉ danh mục có hạn mức (QC vòng 4, R4-963)
  const totalSpent = spentTracked(categories);
  const topCat = [...categories].sort((a, b) => b.spent - a.spent)[0];
  return {
    month,
    today,
    daysLeft,
    cycle,
    periodStart,
    periodEnd: cycle.end(month),
    periodDays: cycle.days(month),
    categories,
    totalLimit,
    totalSpent,
    totalRemaining: totalLimit - totalSpent,
    top: topCat && topCat.spent > 0 ? { key: topCat.key, label: topCat.label, spent: topCat.spent } : null,
  };
}

/** Các số tiền LLM được phép nhắc tới (number guard). */
export function allowedAmounts(ctx: FinanceContext, extra: number[] = []): number[] {
  const out = new Set<number>(extra);
  for (const c of ctx.categories) {
    for (const v of [c.limit, c.spent, c.remaining, c.perDayLeft]) {
      if (v !== null) {
        out.add(v);
        out.add(Math.abs(v)); // "vượt 150.000đ" là |remaining|
      }
    }
  }
  [ctx.totalLimit, ctx.totalSpent, ctx.totalRemaining, Math.abs(ctx.totalRemaining)].forEach((v) => out.add(v));
  return [...out];
}

/** Bản text gọn để nhét vào system prompt (đã format sẵn, LLM chỉ việc chép). */
export function contextForPrompt(ctx: FinanceContext): string {
  const [y, m] = ctx.month.split('-');
  const label = ctx.cycle.payday === 1 ? `Tháng ${m}/${y}` : `Kỳ lương ${ctx.periodStart} → ${ctx.periodEnd}`;
  const lines = ctx.categories.map((c) => {
    if (c.limit === null) return `- ${c.label}: đã chi ${formatVND(c.spent)} (chưa đặt ngân sách)`;
    const state =
      (c.remaining ?? 0) < 0
        ? `VƯỢT ${formatVND(-(c.remaining ?? 0))}`
        : `còn lại ${formatVND(c.remaining ?? 0)} (≈ ${formatVND(c.perDayLeft ?? 0)}/ngày cho ${ctx.daysLeft} ngày còn lại)`;
    return `- ${c.label} [ưu tiên ${c.priority}]: đã chi ${formatVND(c.spent)} / ngân sách ${formatVND(c.limit)}, ${state}`;
  });
  return [
    `${label}, hôm nay ${ctx.today}, còn ${ctx.daysLeft} ngày (tính cả hôm nay).`,
    `Tổng: đã chi ${formatVND(ctx.totalSpent)} / ngân sách ${formatVND(ctx.totalLimit)}, còn lại ${formatVND(ctx.totalRemaining)}.`,
    ctx.top ? `Chi nhiều nhất: ${ctx.top.label} (${formatVND(ctx.top.spent)}).` : 'Chưa có giao dịch tháng này.',
    'Theo danh mục:',
    ...lines,
  ].join('\n');
}
