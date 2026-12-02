import { formatVND, isFixedCost } from '@app/shared';
import type { Repo } from '../data/types';
import { categoryFromText } from '../llm/intent';
import { parseMoney } from '../lib/money';
import { normalizeVN } from '../lib/text';
import { addDays, shortDate } from '../lib/time';
import { parseTimeRange, pastPart, rangeDays, type TimeRange } from '../lib/timeRange';
import { allocate, loadStreakInput, spendingIn } from '../services/dayAllocation';
import type { FinanceContext } from './context';

/**
 * Câu hỏi chi tiêu có mốc thời gian khác "tháng này" ("hôm qua chi bao nhiêu", "tuần này tiêu hết bao nhiêu", "thứ 7
 * này được chi bao nhiêu") khi không có agent hoặc agent lỗi: trả lời bằng code theo đúng khoảng ngày, thay vì câu mẫu
 * số cả tháng (QC 01/12: AG-003, AG-009). Không phải câu hỏi chi tiêu theo thời gian thì null.
 */
export type TimeAsk = 'spent' | 'allowance';

const ALLOWANCE = /\b((duoc|con) (chi|tieu|xai)|(chi|tieu|xai) duoc|nen (chi|tieu)|muc chi|han muc ngay|du chi|bao nhieu de (giu|khong vuot)|ke hoach|plan|phan bo)\b/;
const SPENT = /\b(chi|tieu|xai|het|ton|mat|an nhieu|mua nhieu|nhieu qua)\b/;
/** Câu xin gợi ý hay giả định đã có đường riêng. */
const OTHER = /\b(goi y|an gi|mua gi|nau gi|neu|gia su|du bao|so voi|an uong|bua (sang|trua|toi)|3 bua|ba bua|thuc don)\b/;

export function detectTimeAsk(message: string, ctx: Pick<FinanceContext, 'today' | 'cycle' | 'periodStart' | 'periodEnd'>): { ask: TimeAsk; range: TimeRange } | null {
  const n = normalizeVN(message);
  if (OTHER.test(n)) return null;
  const range = parseTimeRange(message, ctx.today, ctx.cycle);
  if (!range || (range.from === ctx.periodStart && range.to === ctx.periodEnd)) return null;
  if (ALLOWANCE.test(n)) return rangeDays(range) <= 31 ? { ask: 'allowance', range } : null;
  if (SPENT.test(n)) return { ask: 'spent', range };
  return null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Mức chi mỗi ngày của chuỗi ngày chia ngân sách đều từ đầu tháng (vd 170.000đ), còn Tổng quan nói phần còn lại chia cho số
 * ngày còn lại (vd 103.000đ). QC 02/12 vòng 2 thấy hai số trái nhau: khi mức chuỗi ngày cao hơn phần còn lại mỗi ngày, nói
 * thêm con số thứ hai để người dùng biết chi theo mức nào thì cả tháng không vượt. Cùng phép tính với insights.periodState.
 */
function paceNote(ctx: FinanceContext, goal: number): { text: string; amounts: number[] } {
  const flex = ctx.categories.filter((c) => c.limit !== null && c.limit > 0 && !isFixedCost(c.key));
  if (flex.length === 0 || ctx.daysLeft <= 0) return { text: '', amounts: [] };
  const remaining = flex.reduce((t, c) => t + Math.max(0, c.remaining ?? 0), 0);
  const perDay = Math.floor(remaining / ctx.daysLeft / 1000) * 1000;
  if (goal - perDay < 1000) return { text: '', amounts: [] };
  return {
    text: ` Mức này chia đều ngân sách từ đầu tháng. Ngân sách chi tiêu còn ${formatVND(remaining)} cho ${ctx.daysLeft} ngày, nên muốn cả tháng không vượt thì mỗi ngày chỉ nên chi ${formatVND(perDay)}.`,
    amounts: [remaining, perDay, ctx.daysLeft],
  };
}

export async function timeReply(repo: Repo, userId: string, ctx: FinanceContext, message: string, found: { ask: TimeAsk; range: TimeRange }): Promise<{ reply: string; amounts: number[] }> {
  const { ask, range: r } = found;
  const key = categoryFromText(normalizeVN(message));
  const cat = key ? ctx.categories.find((c) => c.key === key) : undefined;

  if (ask === 'spent') {
    const past = pastPart(r, ctx.today);
    if (!past) return { reply: `${cap(r.label)} chưa tới nên chưa có khoản chi nào. Bạn có thể hỏi "${r.scope === 'day' ? 'hôm đó' : 'khoảng đó'} được chi bao nhiêu" để xem mức chi.`, amounts: [] };
    const s = await spendingIn(repo, userId, past, ctx.periodStart, cat?.key ?? null);
    const upTo = r.to > ctx.today ? `, tính tới hôm nay` : '';
    if (s.total === 0) return { reply: `${cap(r.label)}${upTo} bạn chưa ghi khoản chi nào${cat ? ` cho ${cat.label}` : ''}.`, amounts: [] };
    const label = (k: string) => ctx.categories.find((c) => c.key === k)?.label ?? k;
    const parts = [`${cap(r.label)}${upTo} bạn chi ${formatVND(s.total)}${cat ? ` cho ${cat.label}` : ''}`];
    if (past.from < ctx.periodStart && past.to >= ctx.periodStart && s.beforePeriod > 0) {
      parts.push(`trong đó ${formatVND(s.beforePeriod)} là các ngày trước ${shortDate(ctx.periodStart)} (thuộc ${ctx.cycle.payday === 1 ? 'tháng trước' : 'kỳ trước'})`);
    } else if (!cat && s.fixed > 0 && s.fixed < s.total) {
      // Tách như màn Thử thách: phần chi thường ngày (so với mức ngày) và hóa đơn cố định (QC 01/12, AG-003)
      parts.push(`gồm ${formatVND(s.total - s.fixed)} chi thường ngày và ${formatVND(s.fixed)} hóa đơn cố định`);
    }
    const top = !cat && s.byCategory.length > 1 ? s.byCategory[0] : undefined;
    // "Mấy bữa nay ăn nhiều quá" (AG-027): so với cùng số ngày ngay trước đó để có căn cứ "nhiều" hay không
    let compare = '';
    const extra: number[] = [];
    if (r.scope === 'range' && past.to === ctx.today && rangeDays(past) >= 3 && rangeDays(past) <= 31) {
      const n = rangeDays(past);
      const prev = await spendingIn(repo, userId, { from: addDays(past.from, -n), to: addDays(past.from, -1) }, ctx.periodStart, cat?.key ?? null);
      if (prev.total > 0) {
        const diff = s.total - prev.total;
        compare =
          Math.abs(diff) < prev.total * 0.1
            ? ` Gần bằng ${n} ngày trước đó (${formatVND(prev.total)}).`
            : ` ${diff > 0 ? 'Nhiều' : 'Ít'} hơn ${n} ngày trước đó ${formatVND(Math.abs(diff))} (khi đó ${formatVND(prev.total)}).`;
        extra.push(prev.total, Math.abs(diff));
      } else compare = ` ${n} ngày trước đó bạn chưa ghi khoản nào${cat ? ` cho ${cat.label}` : ''}.`;
    }
    // Người dùng nói một con số khác ("sao hôm nay chi tới 3 triệu 7"): không bảo họ nhầm, hỏi họ thấy số đó ở đâu
    const said = parseMoney(message);
    const ask = said && Math.abs(said - s.total) > Math.max(1000, s.total * 0.05) ? ` Bạn đang thấy số ${formatVND(said)} ở màn nào? Mình cùng kiểm tra nhé.` : '';
    return {
      reply: `${parts.join(', ')}.${top ? ` Nhiều nhất là ${label(top[0])}: ${formatVND(top[1])}.` : ''}${compare}${ask}`,
      amounts: [s.total, s.beforePeriod, s.fixed, s.total - s.fixed, ...(top ? [top[1]] : []), ...extra],
    };
  }

  // Được chi bao nhiêu: một danh mục → phần còn lại chia đều theo ngày (như moi_ngay); không danh mục → mức Thử thách
  if (cat) {
    if (cat.limit === null || cat.perDayLeft === null) return { reply: `${cat.label} chưa đặt ngân sách nên Ví chưa chia được theo ngày.`, amounts: [] };
    const first = r.from > ctx.today ? r.from : ctx.today;
    const last = r.to < ctx.periodEnd ? r.to : ctx.periodEnd;
    if (first > last) return { reply: `${cap(r.label)} ${r.to < ctx.today ? 'đã qua' : 'thuộc kỳ ngân sách mới, chưa có hạn mức'}.`, amounts: [] };
    const days = rangeDays({ from: first, to: last });
    const share = cat.perDayLeft * days;
    return {
      reply:
        days === 1
          ? `${cap(r.label)} bạn chi ${cat.label} tối đa ${formatVND(cat.perDayLeft)} là vừa (phần còn lại ${formatVND(Math.max(0, cat.remaining ?? 0))} chia đều cho ${ctx.daysLeft} ngày tới hết tháng).`
          : `${cap(r.label)}: ${cat.label} được chi ${formatVND(share)} cho ${days} ngày${first > r.from ? ' từ hôm nay' : ''}, tức ${formatVND(cat.perDayLeft)} mỗi ngày.`,
      amounts: [cat.perDayLeft, share, Math.max(0, cat.remaining ?? 0)],
    };
  }

  const a = allocate(await loadStreakInput(repo, userId, ctx.today, ctx.cycle, r), r);
  const withGoal = a.days.filter((d) => d.goal !== null);
  if (withGoal.length === 0) {
    return { reply: `${cap(r.label)} chưa có mức chi vì ${r.from > ctx.periodEnd ? 'thuộc kỳ ngân sách mới, bạn chưa đặt ngân sách' : 'bạn chưa đặt ngân sách'}.`, amounts: [] };
  }
  const note = ' Không tính hóa đơn cố định.';
  const tail = a.noGoalDays > 0 ? ` Từ ${shortDate(addDays(ctx.periodEnd, 1))} là kỳ mới, chưa có ngân sách nên chưa tính.` : '';
  if (a.days.length === 1) {
    const d = a.days[0]!;
    if (d.date === ctx.today) {
      const left = a.todayLeft ?? 0;
      const pace = paceNote(ctx, d.goal!);
      return {
        reply: `Hôm nay mức chi của bạn là ${formatVND(d.goal!)}, đã chi ${formatVND(d.spent ?? 0)}, ${left >= 0 ? `còn chi được ${formatVND(left)}` : `đã vượt ${formatVND(-left)}`}.${note}${pace.text}`,
        amounts: [d.goal!, d.spent ?? 0, Math.abs(left), ...pace.amounts],
      };
    }
    if (d.date < ctx.today) {
      const diff = (d.spent ?? 0) - d.goal!;
      return {
        reply: `${cap(r.label)} mức chi là ${formatVND(d.goal!)}, bạn đã chi ${formatVND(d.spent ?? 0)}: ${diff > 0 ? `vượt ${formatVND(diff)}` : 'giữ được trong mức'}.${note}`,
        amounts: [d.goal!, d.spent ?? 0, Math.abs(diff)],
      };
    }
    const pace = paceNote(ctx, d.goal!);
    return { reply: `${cap(r.label)} bạn chi tối đa ${formatVND(d.goal!)} là vừa mức.${note}${pace.text}`, amounts: [d.goal!, ...pace.amounts] };
  }
  const goals = withGoal.map((d) => d.goal!);
  const same = goals.every((g) => g === goals[0]);
  const perDay = same ? ` (mỗi ngày ${formatVND(goals[0]!)})` : '';
  if (r.from > ctx.today) {
    const pace = paceNote(ctx, Math.max(...goals));
    return { reply: `${cap(r.label)} tổng mức chi ${formatVND(a.totalGoal)}${perDay}.${note}${pace.text}${tail}`, amounts: [a.totalGoal, ...goals, ...pace.amounts] };
  }
  if (r.to < ctx.today) {
    const diff = a.spent - a.totalGoal;
    return {
      reply: `${cap(r.label)} tổng mức chi là ${formatVND(a.totalGoal)}, bạn đã chi ${formatVND(a.spent)}: ${diff > 0 ? `vượt ${formatVND(diff)}` : `còn dư ${formatVND(-diff)}`}.${note}`,
      amounts: [a.totalGoal, a.spent, Math.abs(diff)],
    };
  }
  const left = a.todayLeft ?? 0;
  return {
    reply:
      `${cap(r.label)} tổng mức chi là ${formatVND(a.totalGoal)}${perDay}; tới hôm nay bạn đã chi ${formatVND(a.spent)}. ` +
      `Từ hôm nay tới ${shortDate(r.to)} còn mức ${formatVND(a.upcomingGoal)}, riêng hôm nay ${left >= 0 ? `còn chi được ${formatVND(left)}` : `đã vượt ${formatVND(-left)}`}.${note}${tail}`,
    amounts: [a.totalGoal, a.spent, a.upcomingGoal, Math.abs(left), ...goals],
  };
}
