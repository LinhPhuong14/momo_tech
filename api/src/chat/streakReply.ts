import { formatVND, type StreakTodayTip } from '@app/shared';
import type { Repo } from '../data/types';
import { normalizeVN } from '../lib/text';
import { addDays } from '../lib/time';
import { loadStreakInput } from '../services/dayAllocation';
import { computeStreak, streakRecords } from '../services/streak';
import type { FinanceContext } from './context';

/**
 * "Làm sao để tôi đạt được streak hôm nay" (Linh 02/12: nút hỏi nhanh ở Thử thách tuần): trả lời bằng số của chính hôm
 * nay (mức, đã chi, còn được chi) và một việc làm ngay, không giải thích chung chung chuỗi ngày là gì.
 */
const TODAY_STREAK =
  /\b(lam sao|lam the nao|cach nao|the nao|muon|giup)\b.{0,25}\b(dat|giu|co|duoc|len)\b.{0,15}\b(streak|chuoi)\b.{0,20}\b(hom nay|nay)\b|\b(streak|chuoi)\b.{0,10}\bhom nay\b.{0,20}\b(lam sao|the nao|duoc khong|kip khong|con kip)\b/;

export function isTodayStreakAsk(message: string): boolean {
  return TODAY_STREAK.test(normalizeVN(message).replace(/[!?.,…]+$/g, '').trim());
}

/**
 * Tóm tắt "giữ chuỗi hôm nay" có cấu trúc: thẻ ở Thử thách tuần gọi mỗi ngày (GET /api/streak/today-tip), câu trả lời chat
 * ghép từ cùng dữ liệu nên hai nơi nói cùng một số (Linh 02/12).
 */
export async function todayStreakTip(repo: Repo, userId: string, ctx: Pick<FinanceContext, 'today' | 'cycle'>): Promise<StreakTodayTip> {
  const input = await loadStreakInput(repo, userId, ctx.today, ctx.cycle, { from: ctx.today, to: addDays(ctx.today, 1) });
  const s = computeStreak(input);
  const t = s.today;
  const tomorrow = streakRecords(input, [addDays(ctx.today, 1)])[0]!.goal;
  const base = { date: ctx.today, goal: t.goal, spent: t.spent, streak_days: s.past, tomorrow_goal: tomorrow, ask: 'Làm sao để giữ chuỗi ngày hôm nay?', suggestions: [] as string[] };
  if (t.goal === null) {
    return { ...base, left: null, status: 'no_goal', headline: 'Hôm nay chưa có mức chi', tips: ['Đặt ngân sách cho vài mục ở Cài đặt, mục "Ngân sách tháng này", Ví sẽ tính mức mỗi ngày cho bạn.'] };
  }
  const left = t.goal - t.spent;
  if (left < 0) {
    return {
      ...base,
      left,
      status: 'over',
      headline: `Hôm nay đã quá mức ${formatVND(-left)}`,
      tips: [
        'Hôm nay chưa tính vào chuỗi, chuỗi bắt đầu lại từ mai.',
        ...(tomorrow !== null ? [`Mức ngày mai là ${formatVND(tomorrow)}; chi không quá số này là được thêm 1 ngày.`] : []),
      ],
    };
  }
  if (left === 0) {
    return { ...base, left, status: 'at_limit', headline: 'Hôm nay vừa chạm mức', tips: ['Từ giờ tới hết ngày đừng chi thêm khoản nào ngoài hóa đơn là giữ được chuỗi.'] };
  }
  return {
    ...base,
    left,
    status: 'on_track',
    headline: `Còn ${formatVND(left)} để giữ chuỗi hôm nay`,
    tips: [`Từ giờ tới hết ngày, tổng chi thêm không quá ${formatVND(left)} (hóa đơn cố định không tính).`],
    // Câu hỏi tiếp theo thành nút bấm thay cho câu "Hỏi Ví … để …" cuối câu trả lời (Linh 02/12)
    suggestions: [`Ăn tối ${Math.floor(left / 1000)}k ăn gì?`, 'Hôm nay mình đã chi những gì?'],
  };
}

export async function todayStreakReply(repo: Repo, userId: string, ctx: FinanceContext): Promise<{ reply: string; amounts: number[]; suggestions: string[] }> {
  const t = await todayStreakTip(repo, userId, ctx);
  if (t.status === 'no_goal') return { reply: `${t.headline} vì bạn chưa đặt ngân sách tháng này. ${t.tips[0]}`, amounts: [], suggestions: t.suggestions };
  const chain = t.streak_days > 0 ? `Bạn đang có ${t.streak_days} ngày liền. ` : '';
  const head =
    t.status === 'over'
      ? `Hôm nay bạn đã chi ${formatVND(t.spent)}, quá mức ${formatVND(t.goal!)} là ${formatVND(-t.left!)}.`
      : `Hôm nay mức chi là ${formatVND(t.goal!)}, bạn đã chi ${formatVND(t.spent)}, còn ${formatVND(t.left!)}.`;
  return {
    reply: `${chain}${head} ${t.tips.join(' ')}`,
    suggestions: t.suggestions,
    amounts: [t.goal!, t.spent, Math.abs(t.left!), ...(t.tomorrow_goal !== null ? [t.tomorrow_goal] : []), ...(t.streak_days > 0 ? [t.streak_days] : [])],
  };
}
