import { CATEGORY_LABELS, formatVND, isFixedCost, type CategoryKey, type InstallmentDraft } from '@app/shared';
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
  /** Số kỳ người dùng nêu không dùng được ("0 tháng", "30 tháng"): hỏi lại. */
  badMonths?: boolean;
  /** Khoản dưới 100.000đ ("khoản cà phê 45k chuyển sang trả góp"): không trả góp, không ghi gì (QC 02/12 vòng 6 N23). */
  tooSmall?: boolean;
}

const INSTALLMENT_WORD = /\b(tra gop|mua gop|tra sau|vi tra sau|bnpl|chia (?:ra |lam )?\d{1,2} ky)\b/;
const NUM_WORD: Record<string, number> = { hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, chin: 9, 'muoi hai': 12, 'muoi tam': 18, 'hai muoi bon': 24 };
const MIN_TOTAL = 100_000;

export function detectInstallmentAsk(message: string): InstallmentAsk | null {
  const n = normalizeVN(message);
  if (!INSTALLMENT_WORD.test(n)) return null;
  // Ghi một kỳ đang trả ("đang trả góp điện thoại 1tr5 mỗi tháng, ghi giúp kỳ này"): là ghi chi, không phải hỏi trả góp
  if (/\b(ghi|luu|nhap)\b/.test(n) || /\b(moi thang|hang thang|thang nay|ky nay|dang tra)\b/.test(n)) return null;
  const m = /\b(\d{1,2}|hai muoi bon|muoi hai|muoi tam|hai|ba|bon|nam|sau|chin)\s*(?:thang|ky)\b/.exec(n);
  const months = m ? (NUM_WORD[m[1]!] ?? Number(m[1])) : null;
  const badMonths = months !== null && (months < MIN_MONTHS || months > MAX_MONTHS);
  // Bỏ "6 tháng", "3 kỳ" trước khi đọc số tiền để số kỳ không bị hiểu là tiền
  const all = extractMoneyAmounts(n.replace(/\b(\d{1,2}|[a-z ]+?)\s*(?:thang|ky)\b/g, ' '));
  const amounts = all.filter((a) => a >= MIN_TOTAL);
  if (amounts.length === 0 && all.length === 1 && all[0]! > 0) {
    return { total: all[0]!, months: null, category: categoryFromText(n.replace(INSTALLMENT_WORD, ' ')) ?? 'shopping', bought: true, tooSmall: true };
  }
  if (amounts.length !== 1) return null;
  return {
    total: amounts[0]!,
    months: badMonths ? null : months,
    ...(badMonths ? { badMonths: true } : {}),
    category: categoryFromText(n.replace(INSTALLMENT_WORD, ' ')) ?? 'shopping',
    bought: /\b(vua|da|moi)\s+(mua|chot|dat)\b|\b(mua|chot) (?:roi|xong)\b/.test(n),
  };
}

/** Tên món trong câu "vừa mua iPhone 16 18tr trả góp 6 tháng" → "iPhone 16"; không đọc được thì null. */
export function itemTitle(message: string): string | null {
  const m = /(?:mua|chốt|đặt|chot|dat)\s+(?:cái\s+|chiếc\s+|con\s+|cai\s+|chiec\s+)?(.+?)(?=\s+(?:giá\s+|gia\s+|hết\s+|het\s+)?(?:\d+(?:[.,]\d+)?\s*(?:tr|triệu|trieu|k|nghìn|nghin|ngàn|ngan|đ|củ|cu|tỷ|ty)(?![\p{L}])|\d{4,})|\s+(?:trả góp|tra gop|trả sau|tra sau)|[,.]|$)/iu.exec(message);
  const t = m?.[1]?.replace(/\b(rồi|roi|xong)\b/giu, '').trim();
  return t && t.length <= 60 && !/^(trả|tra)\b/iu.test(t) ? (/\p{Lu}/u.test(t) ? t : t[0]!.toLocaleUpperCase('vi') + t.slice(1)) : null;
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const per = (total: number, months: number) => Math.floor(total / months / 1000) * 1000;

export function installmentReply(ctx: FinanceContext, ask: InstallmentAsk, message = ''): { reply: string; amounts: number[]; suggestions: string[]; draft?: InstallmentDraft } {
  const cat = ctx.categories.find((c) => c.key === ask.category);
  const label = cat?.label ?? CATEGORY_LABELS[ask.category as keyof typeof CATEGORY_LABELS] ?? 'Mua sắm';
  const flex = ctx.categories.filter((c) => !isFixedCost(c.key) && c.limit !== null).reduce((s, c) => s + c.limit!, 0);
  // Số ngày của kỳ ngân sách sau (kỳ bắt đầu trả)
  const nextDays = ctx.cycle.days(ctx.cycle.of(addDays(ctx.periodEnd, 1)));
  const ask_ = (k: number) => `Trả góp ${formatVND(ask.total)} ${k} tháng thì sao?`;
  const amounts: number[] = [ask.total];
  if (ask.tooSmall) {
    return {
      reply: `Khoản ${formatVND(ask.total)} dưới ${formatVND(MIN_TOTAL)} nên không chia trả góp được, Ví giữ nguyên như đã ghi. Trả góp hợp với món từ ${formatVND(MIN_TOTAL)} trở lên, như điện thoại hay laptop.`,
      amounts: [ask.total, MIN_TOTAL],
      suggestions: [],
    };
  }

  // Trả một lần: mục chi tháng này còn bao nhiêu sau khoản này
  const left = cat?.remaining ?? null;
  const once =
    left === null
      ? ''
      : left - ask.total >= 0
        ? `Trả một lần thì ${label} tháng này còn ${formatVND(left - ask.total)}.`
        : `Trả một lần thì ${label} tháng này vượt ${formatVND(ask.total - left)} (hiện còn ${formatVND(Math.max(0, left))}).`;
  if (left !== null) amounts.push(Math.abs(left - ask.total), Math.max(0, left));

  if (ask.badMonths) {
    return {
      reply: `Trả góp ${formatVND(ask.total)} trong bao nhiêu tháng? Thường là ${INSTALLMENT_OPTIONS.join(', ')} tháng; bạn chọn một mức để mình tính kỳ trả và ảnh hưởng tới ngân sách.`,
      amounts,
      suggestions: INSTALLMENT_OPTIONS.map(ask_),
    };
  }
  if (ask.months === null) {
    const opts = INSTALLMENT_OPTIONS.map((k) => ({ k, p: per(ask.total, k) }));
    amounts.push(...opts.map((o) => o.p));
    const list = opts.map((o) => `${o.k} tháng ${formatVND(o.p)}`).join(', ');
    // Khuyến nghị có lý do (QC vòng 5): trả thẳng vừa thì trả thẳng; không thì số kỳ ít nhất mà kỳ trả không quá 30% phần chi linh hoạt
    const fit = flex > 0 ? opts.find((o) => o.p / flex <= 0.3) : undefined;
    const advice =
      left !== null && left - ask.total >= 0
        ? `Mình nghiêng về trả thẳng: ${label} vẫn đủ, lại không bị giữ tiền các tháng sau và không mất phí trả góp.`
        : fit
          ? `Nếu trả góp, ${fit.k} tháng là vừa: mỗi kỳ ${formatVND(fit.p)}, chiếm ${Math.round((fit.p / flex) * 100)}% phần chi linh hoạt mỗi tháng (${formatVND(flex)}).`
          : flex > 0
            ? `Cả 12 tháng thì mỗi kỳ vẫn chiếm ${Math.round((opts.at(-1)!.p / flex) * 100)}% phần chi linh hoạt mỗi tháng (${formatVND(flex)}), khá nặng; nên cân nhắc lùi lại hoặc chọn món rẻ hơn.`
            : '';
    if (fit && !(left !== null && left - ask.total >= 0)) amounts.push(flex);
    if (!fit && flex > 0) amounts.push(flex);
    const reply = `Trả góp ${formatVND(ask.total)} thì mỗi kỳ: ${list} (chưa tính phí). ${once} ${advice}`;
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
        ? `Từ kỳ sau, mỗi tháng ${formatVND(p)} tính như hóa đơn cố định, nên phần chi linh hoạt còn ${formatVND(after)} thay vì ${formatVND(flex)}, tức ${formatVND(perDayAfter)} mỗi ngày thay vì ${formatVND(perDayNow)}.`
        : `Mỗi kỳ ${formatVND(p)} lớn hơn cả phần chi linh hoạt mỗi tháng (${formatVND(flex)}), tức các tháng tới gần như không còn tiền cho ăn uống, đi lại.`;
    const share = p / flex;
    const longer = INSTALLMENT_OPTIONS.find((k) => k > ask.months! && per(ask.total, k) / flex <= 0.3);
    if (share > 0.3 && after > 0) {
      weight = `Kỳ trả chiếm ${Math.round(share * 100)}% phần chi linh hoạt, khá nặng${longer ? `; chia ${longer} tháng thì mỗi kỳ ${formatVND(per(ask.total, longer))}` : ''}.`;
      if (longer) amounts.push(per(ask.total, longer));
    }
  }
  const tradeoff = ask.bought
    ? 'Bấm Lưu lịch trả góp bên dưới: tới mỗi kỳ Ví tự ghi khoản trả vào Hóa đơn và trừ vào ngân sách tháng đó.'
    : `Đánh đổi: trả góp giữ tháng này không vượt, đổi lại mỗi tháng bớt ${formatVND(p)} trong ${ask.months} tháng. Chọn cách nào là tuỳ bạn.`;
  const reply = [head, thisMonth, effect, weight, tradeoff].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const others = INSTALLMENT_OPTIONS.filter((k) => k !== ask.months).map(ask_);
  const draft: InstallmentDraft | undefined = ask.bought
    ? { title: itemTitle(message) ?? label, total: ask.total, months: ask.months, category: ask.category, per_month: p, first_due: firstDue }
    : undefined;
  return { reply, amounts, suggestions: others, ...(draft ? { draft } : {}) };
}


/**
 * Câu nối sau câu hỏi trả góp ("thế 12 tháng thì sao", "còn 3 kỳ?"): lấy giá từ câu hỏi trả góp gần nhất của người dùng.
 * Không có agent thì trước đây bị từ chối ngoài phạm vi (QC 02/12).
 */
export function installmentFollowUp(message: string, history: { role: string; content: unknown }[]): InstallmentAsk | null {
  const n = normalizeVN(message).replace(/[!?.,…]+/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /^(?:(?:the|con|vay|neu|the con|vay con|con neu)\s+)?(?:tra gop\s+)?(\d{1,2}|muoi hai|hai|ba|bon|nam|sau|chin)\s*(?:thang|ky)(?:\s+(?:thi sao|thi|sao|nhi|duoc khong|the nao|thi the nao))*$/.exec(n);
  if (!m) return null;
  const months = NUM_WORD[m[1]!] ?? Number(m[1]);
  for (let i = history.length - 1; i >= 0 && i >= history.length - 6; i--) {
    const h = history[i]!;
    if (h.role !== 'user' || typeof h.content !== 'string') continue;
    const prev = detectInstallmentAsk(h.content);
    if (prev) return months < MIN_MONTHS || months > MAX_MONTHS ? { ...prev, months: null, badMonths: true } : { ...prev, months, badMonths: undefined };
  }
  return null;
}
