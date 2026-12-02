import { CATEGORY_LABELS, formatVND, isFixedCost, type CategoryKey } from '@app/shared';
import { categoryFromText, INVEST } from '../llm/intent';
import { extractMoneyAmounts } from '../lib/money';
import { normalizeVN } from '../lib/text';
import type { FinanceContext } from './context';

/**
 * "Cuối tuần đi ăn lẩu 250k với bạn có ổn không", "có nên mua áo khoác 400k không", "uống cà phê 45k mỗi ngày thì sao"
 * (QC 02/12 vòng 5, Q08, Q09, Q19): người dùng hỏi một khoản chi (hay một thói quen) có ổn không. Trả lời theo thứ tự:
 * kết luận bằng số, lý do, phương án trong ngân sách, đánh đổi; đổi ngân sách chỉ là lựa chọn cuối. Không soạn thẻ.
 */
export interface AffordAsk {
  amount: number;
  category: CategoryKey;
  /** Thói quen mỗi ngày ("mỗi ngày", "ngày nào cũng"): tính cho các ngày còn lại của tháng. */
  daily: boolean;
  /** Đi cùng người khác ("với bạn", "cả nhóm"): có thể chia tiền. */
  shared: boolean;
  /** Tên khoản để nhắc lại, ví dụ "bữa lẩu", "áo khoác". */
  what: string;
}

// "Có nên mua X" vẫn đi mô phỏng cuối tháng như trước (test voiceIntent); ở đây chỉ "có ổn không", "thì sao"
const ASK = /\b(co on khong|on khong|on ko|co sao khong|thi sao|co hop ly khong|hop ly khong)\b/;
const DAILY = /\b(moi ngay|ngay nao cung|hang ngay|1 ngay 1|mot ngay mot)\b/;
const NOT_AFFORD = /\b(neu|gia su|gia nhu|tra gop|tra sau|ngan sach|han muc|an gi|mon gi|goi y|nen an|nen mua gi|tiet kiem|de danh|chia|bao nhieu)\b/;

export function detectAffordAsk(message: string): AffordAsk | null {
  const n = normalizeVN(message).replace(/[!?.,…]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!ASK.test(n) || NOT_AFFORD.test(n) || INVEST.test(n)) return null;
  const amounts = extractMoneyAmounts(n);
  if (amounts.length !== 1 || amounts[0]! < 5_000) return null;
  const cat = categoryFromText(n) ?? (/\b(lau|nuong|nhau|buffet|an toi|an trua|an sang|tra sua|ca phe|cafe|com|pho|bun)\b/.test(n) ? 'food' : 'shopping');
  const what =
    /\blau\b/.test(n) ? 'bữa lẩu' : /\b(nuong|buffet|nhau)\b/.test(n) ? 'bữa đó' : /\b(ca phe|cafe)\b/.test(n) ? 'ly cà phê' : /\btra sua\b/.test(n) ? 'ly trà sữa' : cat === 'food' ? 'bữa này' : 'món này';
  return { amount: amounts[0]!, category: cat, daily: DAILY.test(n), shared: /\b(voi ban|voi nguoi yeu|ca nhom|ca lop|voi dong nghiep|voi gia dinh|ca nha)\b/.test(n), what };
}

const floor1k = (v: number) => Math.floor(v / 1000) * 1000;

export function affordReply(ctx: FinanceContext, ask: AffordAsk): { reply: string; amounts: number[] } {
  const cat = ctx.categories.find((c) => c.key === ask.category);
  const label = cat?.label ?? CATEGORY_LABELS[ask.category as keyof typeof CATEGORY_LABELS] ?? 'Mua sắm';
  if (!cat || cat.limit === null || cat.remaining === null) {
    return { reply: `${label} chưa có ngân sách nên mình chưa nói được khoản ${formatVND(ask.amount)} có ổn không. Đặt ngân sách cho ${label} rồi hỏi lại nhé.`, amounts: [ask.amount] };
  }
  const left = cat.remaining;
  const days = Math.max(1, ctx.daysLeft);
  const amounts: number[] = [ask.amount, Math.max(0, left), days];

  if (ask.daily) {
    const total = ask.amount * days;
    const half = ask.amount * Math.ceil(days / 2);
    amounts.push(total, Math.abs(left - total), half);
    if (total <= left) {
      const rest = left - total;
      amounts.push(rest);
      return { reply: `Được: ${formatVND(ask.amount)} mỗi ngày trong ${days} ngày còn lại là ${formatVND(total)}, ${label} còn ${formatVND(Math.max(0, left))} nên vẫn dư ${formatVND(rest)}. Đánh đổi là phần dư đó là tất cả những gì còn cho các khoản ${label} khác.`, amounts };
    }
    const fitDays = Math.floor(Math.max(0, left) / ask.amount);
    amounts.push(fitDays);
    return {
      reply:
        `Chưa ổn: ${formatVND(ask.amount)} mỗi ngày trong ${days} ngày còn lại là ${formatVND(total)}, trong khi ${label} chỉ còn ${formatVND(Math.max(0, left))}, vượt ${formatVND(total - left)}. ` +
        `Trong ngân sách thì ${left >= ask.amount ? `chỉ đủ ${fitDays} ngày như vậy; hai ngày một lần là ${formatVND(half)}${half <= left ? ', vừa' : ', vẫn vượt'}` : 'chưa đủ cả một lần'}. ` +
        `Giữ thói quen này thì các khoản ${label} khác gần như không còn tiền.`,
      amounts,
    };
  }

  const after = left - ask.amount;
  const perDayAfter = floor1k(Math.max(0, after) / days);
  amounts.push(Math.abs(after), perDayAfter);
  if (after >= 0) {
    return {
      reply: `Ổn: ${label} còn ${formatVND(left)} cho ${days} ngày, chi ${ask.what} ${formatVND(ask.amount)} xong còn ${formatVND(after)}, tức ${formatVND(perDayAfter)} mỗi ngày cho các khoản ${label} còn lại.${perDayAfter < 20_000 && isFood(ask.category) ? ' Mức đó khá chật cho ăn uống, các ngày sau nên tự nấu nhiều hơn.' : ''}`,
      amounts,
    };
  }
  // Vượt: phương án trong ngân sách trước (chia tiền, chọn rẻ hơn), mục còn dư chỉ là lựa chọn cuối
  const half = floor1k(ask.amount / 2);
  const options: string[] = [];
  if (ask.shared) {
    options.push(`chia đôi với bạn thì phần bạn ${formatVND(half)}, ${label} ${half <= left ? `còn ${formatVND(left - half)}` : `vẫn vượt ${formatVND(half - left)}`}`);
    amounts.push(half, Math.abs(left - half));
  }
  if (left > 0) options.push(`chọn ${ask.what === 'món này' ? 'món' : 'chỗ'} dưới ${formatVND(floor1k(left))}`);
  const donor = ctx.categories
    .filter((c) => c.key !== cat.key && !isFixedCost(c.key) && c.remaining !== null && c.remaining >= -after)
    .sort((a, b) => (b.remaining ?? 0) - (a.remaining ?? 0))[0];
  if (donor) amounts.push(donor.remaining!, donor.remaining! + after);
  return {
    reply:
      `Hơi quá: ${label} còn ${formatVND(Math.max(0, left))} cho ${days} ngày, ${ask.what} ${formatVND(ask.amount)} sẽ làm ${label} vượt ${formatVND(-after)}.` +
      (options.length ? ` Trong ngân sách: ${options.join(', hoặc ')}.` : '') +
      (donor ? ` Nếu vẫn muốn đúng ${formatVND(ask.amount)} thì có thể lấy từ ${donor.label} (còn ${formatVND(donor.remaining!)}, lấy xong còn ${formatVND(donor.remaining! + after)}); chọn cách nào là tuỳ bạn.` : ' Chọn cách nào là tuỳ bạn.'),
    amounts,
  };
}

const isFood = (k: CategoryKey) => k === 'food';
