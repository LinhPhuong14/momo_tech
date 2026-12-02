import { formatVND, isFixedCost, simSummary } from '@app/shared';
import type { Repo } from '../data/types';
import { extractMoneyAmounts } from '../lib/money';
import { normalizeVN } from '../lib/text';
import { addDays } from '../lib/time';
import { buildSimModel, HISTORY_DAYS } from '../services/spendSim';
import type { FinanceContext } from './context';

/**
 * Câu hỏi "vì sao" về một con số hay lời gợi ý của Ví (QC 02/12 vòng 5, Q07, Q13, Q16): trả lời bằng chính phép tính,
 * không đọc lại số dư, không từ chối. Số liệu do code tính.
 */
export type ExplainAsk = 'overspend' | 'picks' | 'per_day';

const WHY = String.raw`(vi sao|tai sao|sao|giai thich|tinh sao|o dau ra|tu dau ra|lam sao ra)`;
const OVERSPEND = new RegExp(String.raw`\b${WHY}\b.{0,40}\b(vuot|lo|het tien|thieu tien|khong du)\b`);
const PICKS = new RegExp(String.raw`\b${WHY}\b.{0,20}\b(goi y|chon|dua|de xuat)\b.{0,20}\b(mon|may mon|nhung mon|cac mon|cai nay|mon nay)\b`);
// Chỉ hỏi về mức Ví đưa ra ("tại sao khuyên 103k mỗi ngày"), không phải kể thói quen ("cà phê 45k mỗi ngày thì sao")
const PER_DAY = new RegExp(String.raw`\b${WHY}\b.{0,30}\b(moi ngay|1 ngay|mot ngay|muc ngay|muc chi)\b`);
const HABIT = /\b(uong|an|mua|di|choi|hut|nap|tieu|chi)\b.{0,25}\b(moi ngay|hang ngay|ngay nao cung)\b/;

export function detectExplain(message: string): ExplainAsk | null {
  const n = normalizeVN(message).replace(/[!?.,…]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (PICKS.test(n)) return 'picks';
  if (OVERSPEND.test(n)) return 'overspend';
  if (PER_DAY.test(n) && !HABIT.test(n)) return 'per_day';
  return null;
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const floor1k = (v: number) => Math.floor(v / 1000) * 1000;

/** Phần chi linh hoạt còn lại (mọi mục trừ hóa đơn cố định) và mức mỗi ngày, cùng cách tính với Tổng quan. */
function flexLeft(ctx: FinanceContext): number {
  return ctx.categories.filter((c) => !isFixedCost(c.key) && c.remaining !== null).reduce((s, c) => s + Math.max(0, c.remaining!), 0);
}

export async function explainReply(repo: Repo, userId: string, ctx: FinanceContext, ask: ExplainAsk, lastAssistant: string | null): Promise<{ reply: string; amounts: number[] }> {
  if (ask === 'per_day') {
    const left = flexLeft(ctx);
    const per = floor1k(left / Math.max(1, ctx.daysLeft));
    const fixed = ctx.categories.filter((c) => isFixedCost(c.key) && c.limit !== null);
    const fixedNote = fixed.length ? ` Hóa đơn cố định (${fixed.map((c) => c.label).join(', ')}) không tính vào vì đó là khoản phải trả, không phải tiền tiêu hằng ngày.` : '';
    return {
      reply: `Mức ${formatVND(per)} mỗi ngày là phần còn lại của các mục chi ${formatVND(left)} chia đều cho ${ctx.daysLeft} ngày tới hết tháng (tính cả hôm nay).${fixedNote} Ngày nào chi ít hơn thì phần dư cộng vào các ngày sau.`,
      amounts: [per, left, ctx.daysLeft],
    };
  }

  if (ask === 'picks') {
    const said = lastAssistant ?? '';
    const amount = extractMoneyAmounts(normalizeVN(said))[0] ?? null;
    const level = amount ? `giá cao nhất không quá ${formatVND(amount)}, đúng mức trong câu trước` : 'giá vừa mức một bữa của bạn';
    return {
      reply: `Mình chọn các món có ${level}, quán đang bán, ưu tiên món sát mức đó và được đánh giá cao, mỗi loại một món để bạn dễ chọn. Giá là giá mẫu tham khảo; muốn đổi kiểu món (không cay, ăn chay, món nước) thì nói mình lọc lại.`,
      amounts: amount ? [amount] : [],
    };
  }

  // Vì sao sắp vượt: mục chi linh hoạt kéo dự báo vượt nhiều nhất, không đổ cho hóa đơn cố định
  const today = ctx.today;
  const [budgets, txns] = await Promise.all([repo.listBudgets(userId, ctx.month), repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today)]);
  const model = buildSimModel({ userId, today, cycle: ctx.cycle, budgets, txns, target: 'current' });
  const sum = simSummary(model);
  const since = txns.filter((t) => !t.isIncome).reduce((m, t) => (t.date < m ? t.date : m), today);
  const over = sum.byCategory
    .filter((c) => !isFixedCost(c.key) && c.limit !== null && c.projected > c.limit)
    .map((c) => ({ ...c, excess: c.projected - c.limit! }))
    .sort((a, b) => b.excess - a.excess);
  const fixedHigh = ctx.categories.find((c) => isFixedCost(c.key) && c.pct !== null && c.pct >= 0.8);
  const fixedNote = fixedHigh ? ` ${fixedHigh.label} đã dùng ${Math.round(fixedHigh.pct! * 100)}% là bình thường vì hóa đơn trả gần hết từ đầu tháng.` : '';
  if (over.length === 0) {
    const total = sum.projectedSpend;
    return {
      reply: `Theo nhịp chi từ ${ddmm(since)} tới nay, tháng này chưa có mục nào vượt: tới hết ${ddmm(sum.periodEnd)} bạn dự kiến chi ${formatVND(total)}${sum.flexibleBudget !== null ? ` trên ${formatVND(sum.flexibleBudget)} ngân sách chi tiêu` : ''}.${fixedNote}`,
      amounts: [total, ...(sum.flexibleBudget !== null ? [sum.flexibleBudget] : [])],
    };
  }
  const top = over[0]!;
  const cat = ctx.categories.find((c) => c.key === top.key);
  const pct = cat?.pct !== null && cat?.pct !== undefined ? Math.round(cat.pct * 100) : null;
  const perDayToKeep = cat && cat.remaining !== null ? floor1k(Math.max(0, cat.remaining) / Math.max(1, ctx.daysLeft)) : null;
  const amounts = [top.projected, top.excess, top.limit!, ...(cat ? [cat.spent] : []), ...(perDayToKeep !== null ? [perDayToKeep] : [])];
  const second = over[1];
  if (second) amounts.push(second.excess);
  return {
    reply:
      `Mục kéo tháng này vượt là ${top.label}: đã chi ${formatVND(cat?.spent ?? 0)}${pct !== null ? ` (${pct}% ngân sách)` : ''} khi còn ${ctx.daysLeft} ngày. ` +
      `Theo nhịp chi từ ${ddmm(since)}, tới hết ${ddmm(sum.periodEnd)} ${top.label} sẽ chi ${formatVND(top.projected)}, vượt ${formatVND(top.excess)}.` +
      (second ? ` ${second.label} cũng có thể vượt ${formatVND(second.excess)}.` : '') +
      fixedNote +
      (perDayToKeep !== null ? ` Muốn giữ ${top.label} trong ngân sách thì mỗi ngày chi không quá ${formatVND(perDayToKeep)} cho mục này.` : ''),
    amounts,
  };
}
