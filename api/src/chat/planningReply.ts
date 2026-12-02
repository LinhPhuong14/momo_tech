import { CATEGORY_LABELS, formatVND, isFixedCost, type CategoryKey } from '@app/shared';
import type { Repo } from '../data/types';
import { categoryFromText } from '../llm/intent';
import { extractMoneyAmounts } from '../lib/money';
import { normalizeVN } from '../lib/text';
import { previousMonth } from '../lib/time';
import type { FinanceContext } from './context';

/**
 * Câu hỏi lập kế hoạch (QC 02/12 vòng 2: trước đây ra thẻ món ăn):
 * - "tháng sau nên đặt ngân sách ăn uống bao nhiêu": dựa trên số đã chi 3 tháng ngân sách gần nhất;
 * - "mua iphone 25 triệu bao lâu thì đủ": dựa trên tiền vào trừ tiền chi trung bình mỗi tháng.
 * Số liệu do code tính từ lịch sử; không dùng LLM.
 */
export type PlanAsk = 'next_budget' | 'save_for';

const NEXT_BUDGET = /\b(thang sau|thang toi|ky sau|ky toi)\b.{0,40}\b(nen|bao nhieu|dat|de)\b.{0,30}\b(ngan sach|han muc)\b|\b(nen dat|dat)\s+(ngan sach|han muc)\b.{0,40}\b(thang sau|thang toi|ky sau)\b/;
const SAVE_FOR = /\b(bao lau|may thang|bao nhieu thang|khi nao|bao gio)\b.{0,20}\b(thi |moi )?(du|mua duoc|de du|gom du|tiet kiem du)\b|\b(de danh|tiet kiem|gom|danh dum)\b.{0,40}\b(bao lau|may thang|bao nhieu thang)\b/;

export function detectPlanAsk(message: string): PlanAsk | null {
  const n = normalizeVN(message);
  if (NEXT_BUDGET.test(n)) return 'next_budget';
  if (SAVE_FOR.test(n) && extractMoneyAmounts(n).length > 0) return 'save_for';
  return null;
}

const round50k = (v: number) => Math.round(v / 50_000) * 50_000;
const round1k = (v: number) => Math.round(v / 1000) * 1000;

/** Tổng chi theo mục và tiền vào của từng tháng ngân sách đã xong (tối đa 3 tháng gần nhất có dữ liệu). */
async function pastMonths(repo: Repo, userId: string, ctx: FinanceContext) {
  const out: { month: string; byCat: Map<string, number>; spent: number; income: number }[] = [];
  let m = ctx.cycle.of(ctx.today);
  for (let i = 0; i < 3; i++) {
    m = previousMonth(m);
    const txns = await repo.listTransactions(userId, ctx.cycle.start(m), ctx.cycle.end(m));
    if (txns.length === 0) break;
    const byCat = new Map<string, number>();
    let spent = 0;
    let income = 0;
    for (const t of txns) {
      if (t.isIncome) income += t.amount;
      else {
        spent += t.amount;
        byCat.set(t.category, (byCat.get(t.category) ?? 0) + t.amount);
      }
    }
    out.push({ month: m, byCat, spent, income });
  }
  return out;
}

const mm = (month: string) => `tháng ${Number(month.slice(5, 7))}`;

export async function planReply(repo: Repo, userId: string, ctx: FinanceContext, ask: PlanAsk, message: string): Promise<{ reply: string; amounts: number[] }> {
  const past = await pastMonths(repo, userId, ctx);
  if (ask === 'next_budget') {
    const key = (categoryFromText(normalizeVN(message)) ?? null) as CategoryKey | null;
    const cat = key ? ctx.categories.find((c) => c.key === key) : undefined;
    const label = cat?.label ?? (key ? CATEGORY_LABELS[key as keyof typeof CATEGORY_LABELS] : null);
    if (past.length === 0) {
      return { reply: 'Ví chưa có đủ tháng trước để tính. Bạn dùng hết tháng này rồi hỏi lại, hoặc đặt theo số đã chi tới giờ cộng thêm phần cho các ngày còn lại nhé.', amounts: [] };
    }
    if (!key || !label) {
      const avg = round1k(past.reduce((t, p) => t + p.spent, 0) / past.length);
      return {
        reply: `${past.length} tháng gần nhất bạn chi trung bình ${formatVND(avg)} mỗi tháng (kể cả hóa đơn). Bạn muốn mình tính cho mục nào, ví dụ "tháng sau nên đặt ngân sách ăn uống bao nhiêu"?`,
        amounts: [avg],
      };
    }
    const vals = past.map((p) => p.byCat.get(key) ?? 0);
    const avg = round1k(vals.reduce((a, b) => a + b, 0) / vals.length);
    const suggest = Math.max(50_000, round50k(avg));
    const list = past.map((p, i) => `${mm(p.month)} ${formatVND(vals[i]!)}`).join(', ');
    const now = cat ? ` Tháng này bạn đã chi ${formatVND(cat.spent)}${cat.limit !== null ? ` trên ${formatVND(cat.limit)}` : ''}.` : '';
    const fixed = isFixedCost(key) ? ' Đây là hóa đơn cố định nên đặt đúng bằng số hóa đơn hằng tháng là đủ.' : '';
    return {
      reply: `${label} ${past.length} tháng gần nhất: ${list}, trung bình ${formatVND(avg)}.${now} Tháng sau bạn đặt khoảng ${formatVND(suggest)} (trung bình làm tròn 50.000đ). Muốn tiết kiệm hơn thì đặt thấp hơn một chút và theo dõi ở Thử thách tuần.${fixed} Ngân sách tháng sau bạn đặt ở Tổng quan, nút "Tháng sau".`,
      amounts: [...vals, avg, suggest, ...(cat ? [cat.spent, ...(cat.limit !== null ? [cat.limit] : [])] : [])],
    };
  }

  const target = Math.max(...extractMoneyAmounts(normalizeVN(message)));
  const withIncome = past.filter((p) => p.income > 0);
  if (withIncome.length === 0) {
    return { reply: `Ví chưa thấy khoản tiền vào nào ở các tháng trước nên chưa tính được bao lâu thì đủ ${formatVND(target)}. Bạn ghi lương hoặc tiền vào rồi hỏi lại nhé.`, amounts: [target] };
  }
  const saved = round1k(withIncome.reduce((t, p) => t + p.income - p.spent, 0) / withIncome.length);
  if (saved <= 0) {
    return {
      reply: `${withIncome.length} tháng gần nhất bạn chi nhiều hơn hoặc bằng tiền vào (trung bình hụt ${formatVND(-saved)} mỗi tháng), nên chưa để dành được cho khoản ${formatVND(target)}. Bạn thử bớt chi ở màn Mô phỏng để xem mỗi tháng dư được bao nhiêu nhé.`,
      amounts: [target, -saved],
    };
  }
  const months = Math.ceil(target / saved);
  return {
    reply: `${withIncome.length} tháng gần nhất bạn để dư trung bình ${formatVND(saved)} mỗi tháng (tiền vào trừ tiền chi). Giữ nhịp này thì ${months <= 1 ? 'chưa tới 1 tháng' : `khoảng ${months} tháng`} là đủ ${formatVND(target)}. Muốn nhanh hơn, mỗi tháng bớt thêm một ít rồi xem kết quả ở màn Mô phỏng.`,
    amounts: [target, saved, months],
  };
}
