import { CATEGORY_LABELS, formatVND, isFixedCost, type CategoryKey } from '@app/shared';
import { categoryFromText } from '../llm/intent';
import { extractMoneyAmounts } from '../lib/money';
import { normalizeVN } from '../lib/text';
import { addDays } from '../lib/time';
import { INSTALLMENT_OPTIONS, installmentSchedule, MAX_MONTHS, MIN_MONTHS } from '../services/installment';
import type { FinanceContext } from './context';

/**
 * "Nếu mua iPhone 18 triệu trả góp 6 tháng thì sao" (BNPL, #14 mục 3): so trả một lần với trả góp bằng số của chính người
 * dùng, nói rõ đánh đổi và để người dùng chọn (Linh 02/12: trả lời trước, nêu đánh đổi, không mặc định bảo đổi ngân sách).
 * Không ghi gì, không soạn thẻ. Chưa tính phí: phí thật tuỳ nơi cho trả góp, Ví không bịa con số đó.
 */
export interface InstallmentAsk {
  total: number;
  /** null = không nêu số kỳ: so sánh 3, 6, 12 kỳ. */
  months: number | null;
  category: CategoryKey;
  /** Đã mua rồi ("vừa mua … trả góp"), không phải đang cân nhắc. */
  bought: boolean;
}

const INSTALLMENT_WORD = /\b(tra gop|mua gop|tra sau|vi tra sau|bnpl|chia (?:ra |lam )?\d{1,2} ky)\b/;
const NUM_WORD: Record<string, number> = { hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, chin: 9, 'muoi hai': 12, 'muoi tam': 18, 'hai muoi bon': 24 };
const MIN_TOTAL = 100_000;

export function detectInstallmentAsk(message: string): InstallmentAsk | null {
  const n = normalizeVN(message);
  if (!INSTALLMENT_WORD.test(n)) return null;
  const m = /\b(\d{1,2}|hai muoi bon|muoi hai|muoi tam|hai|ba|bon|nam|sau|chin)\s*(?:thang|ky)\b/.exec(n);
  const months = m ? (NUM_WORD[m[1]!] ?? Number(m[1])) : null;
  if (months !== null && (months < MIN_MONTHS || months > MAX_MONTHS)) return null;
  // Bỏ "6 tháng", "3 kỳ" trước khi đọc số tiền để số kỳ không bị hiểu là tiền
  const amounts = extractMoneyAmounts(n.replace(/\b(\d{1,2}|[a-z ]+?)\s*(?:thang|ky)\b/g, ' ')).filter((a) => a >= MIN_TOTAL);
  if (amounts.length !== 1) return null;
  return {
    total: amounts[0]!,
    months,
    category: categoryFromText(n.replace(INSTALLMENT_WORD, ' ')) ?? 'shopping',
    bought: /\b(vua|da|moi)\s+(mua|chot|dat)\b|\b(mua|chot) (?:roi|xong)\b/.test(n),
  };
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const per = (total: number, months: number) => Math.floor(total / months / 1000) * 1000;

export function installmentReply(ctx: FinanceContext, ask: InstallmentAsk): { reply: string; amounts: number[]; suggestions: string[] } {
  const cat = ctx.categories.find((c) => c.key === ask.category);
  const label = cat?.label ?? CATEGORY_LABELS[ask.category as keyof typeof CATEGORY_LABELS] ?? 'Mua sắm';
  const flex = ctx.categories.filter((c) => !isFixedCost(c.key) && c.limit !== null).reduce((s, c) => s + c.limit!, 0);
  // Số ngày của kỳ ngân sách sau (kỳ bắt đầu trả)
  const nextDays = ctx.cycle.days(ctx.cycle.of(addDays(ctx.periodEnd, 1)));
  const ask_ = (k: number) => `Trả góp ${formatVND(ask.total)} ${k} tháng thì sao?`;
  const amounts: number[] = [ask.total];

  // Trả một lần: mục chi tháng này còn bao nhiêu sau khoản này
  const left = cat?.remaining ?? null;
  const once =
    left === null
      ? ''
      : left - ask.total >= 0
        ? `Trả một lần thì ${label} tháng này còn ${formatVND(left - ask.total)}.`
        : `Trả một lần thì ${label} tháng này vượt ${formatVND(ask.total - left)} (hiện còn ${formatVND(Math.max(0, left))}).`;
  if (left !== null) amounts.push(Math.abs(left - ask.total), Math.max(0, left));

  if (ask.months === null) {
    const opts = INSTALLMENT_OPTIONS.map((k) => ({ k, p: per(ask.total, k) }));
    amounts.push(...opts.map((o) => o.p));
    const list = opts.map((o) => `${o.k} tháng ${formatVND(o.p)}`).join(', ');
    const reply =
      `Trả góp ${formatVND(ask.total)} thì mỗi kỳ khoảng: ${list} (chưa tính phí; phí thật tuỳ nơi cho trả góp). ${once} ` +
      `Kỳ trả được tính như hóa đơn cố định từ kỳ ngân sách sau, nên càng ít kỳ thì mỗi tháng càng chật. Bạn muốn xem kỹ phương án nào?`;
    return { reply: reply.replace(/\s+/g, ' ').trim(), amounts, suggestions: INSTALLMENT_OPTIONS.map(ask_) };
  }

  const plan = installmentSchedule(ask.total, ask.months, ctx.today, ctx.cycle);
  const p = plan[1]?.amount ?? plan[0]!.amount;
  const firstDue = plan[0]!.due;
  const lastDue = plan.at(-1)!.due;
  amounts.push(p, plan[0]!.amount);
  const head = `${ask.bought ? 'Khoản' : 'Trả góp'} ${formatVND(ask.total)} chia ${ask.months} tháng: mỗi kỳ ${formatVND(p)}${plan[0]!.amount !== p ? ` (kỳ đầu ${formatVND(plan[0]!.amount)})` : ''}, từ ${ddmm(firstDue)} tới ${ddmm(lastDue)}, chưa tính phí.`;
  const thisMonth = ask.bought ? '' : `Tháng này ${label} giữ nguyên${left !== null ? `, còn ${formatVND(Math.max(0, left))}` : ''}. ${once.replace(/ \(hiện còn [^)]*\)/, '')}`;

  let effect = '';
  let weight = '';
  if (flex > 0) {
    const after = flex - p;
    const perDayNow = Math.floor(flex / nextDays / 1000) * 1000;
    const perDayAfter = Math.floor(Math.max(0, after) / nextDays / 1000) * 1000;
    amounts.push(flex, Math.max(0, after), perDayNow, perDayAfter);
    effect =
      after > 0
        ? `Từ kỳ sau, mỗi tháng ${formatVND(p)} tính như hóa đơn cố định, nên phần chi linh hoạt còn ${formatVND(after)} thay vì ${formatVND(flex)}, khoảng ${formatVND(perDayAfter)} mỗi ngày thay vì ${formatVND(perDayNow)}.`
        : `Mỗi kỳ ${formatVND(p)} lớn hơn cả phần chi linh hoạt mỗi tháng (${formatVND(flex)}), tức các tháng tới gần như không còn tiền cho ăn uống, đi lại.`;
    const share = p / flex;
    const longer = INSTALLMENT_OPTIONS.find((k) => k > ask.months! && per(ask.total, k) / flex <= 0.3);
    if (share > 0.3 && after > 0) {
      weight = `Kỳ trả chiếm ${Math.round(share * 100)}% phần chi linh hoạt, khá nặng${longer ? `; chia ${longer} tháng thì mỗi kỳ ${formatVND(per(ask.total, longer))}` : ''}.`;
      if (longer) amounts.push(per(ask.total, longer));
    }
  }
  const tradeoff = ask.bought
    ? 'Tới mỗi kỳ, bạn ghi khoản trả vào Hóa đơn để Ví tính đúng ngân sách tháng đó.'
    : `Đánh đổi: trả góp giữ tháng này không vượt, đổi lại mỗi tháng bớt ${formatVND(p)} trong ${ask.months} tháng. Chọn cách nào là tuỳ bạn.`;
  const reply = [head, thisMonth, effect, weight, tradeoff].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const others = INSTALLMENT_OPTIONS.filter((k) => k !== ask.months).map(ask_);
  return { reply, amounts, suggestions: others };
}

