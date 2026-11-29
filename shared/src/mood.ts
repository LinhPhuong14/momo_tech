import type { BudgetStatus, CategoryKey } from './contract';
import { formatVND } from './format';

/**
 * Tâm trạng của nhân vật trợ lý, suy ra hoàn toàn từ số liệu API đã trả về
 * (status từng danh mục + số ngày streak). Không gọi LLM, không gọi thêm API.
 */
export type Mood = 'calm' | 'worried' | 'stressed' | 'celebrate';

export const MOOD_LABELS: Record<Mood, string> = {
  calm: 'thảnh thơi',
  worried: 'lo lắng',
  stressed: 'hoảng',
  celebrate: 'ăn mừng',
};

/** Streak tối thiểu để nhân vật ăn mừng khi chưa biết thang mốc của người dùng. */
export const CELEBRATE_MIN_STREAK = 3;

/**
 * Danh mục chi cố định (Hóa đơn): đóng một lần mỗi tháng nên chạm 90% là bình thường.
 * Chỉ khi VƯỢT hạn mức mới làm nhân vật đổi nét mặt.
 */
const FIXED_COST_KEYS: ReadonlySet<string> = new Set(['bills']);

export function isFixedCost(key: string): boolean {
  return FIXED_COST_KEYS.has(key);
}

export interface MoodCategory {
  key: CategoryKey;
  label: string;
  status: BudgetStatus;
  limit: number | null;
  spent: number;
  remaining: number | null;
}

export interface MoodInput {
  categories: MoodCategory[];
  totalLimit?: number;
  totalSpent?: number;
  /** null/undefined = chưa có dữ liệu streak. */
  streakDays?: number | null;
  /** Mốc đầu tiên trong thang streak của người dùng (`StreakResponse.milestones[0]`); mặc định CELEBRATE_MIN_STREAK. */
  celebrateFrom?: number | null;
}

export interface MoodResult {
  mood: Mood;
  /** Danh mục khiến nhân vật đổi nét mặt (null khi calm/celebrate). */
  focus: MoodCategory | null;
  /** Một câu thay cho bảng số. */
  line: string;
}

const excessOf = (c: MoodCategory) => c.spent - (c.limit ?? 0);

export function moodOf(input: MoodInput): MoodResult {
  const cats = input.categories.filter((c) => c.limit !== null);

  const over = cats.filter((c) => c.status === 'over').sort((a, b) => excessOf(b) - excessOf(a));
  if (over.length > 0) {
    const top = over[0]!;
    const more = over.length > 1 ? ` (và ${over.length - 1} mục khác)` : '';
    return {
      mood: 'stressed',
      focus: top,
      line: `${top.label} đã vượt ${formatVND(excessOf(top))}${more}. Mình gỡ cùng nhau nhé!`,
    };
  }

  const danger = cats
    .filter((c) => c.status === 'danger' && !FIXED_COST_KEYS.has(c.key))
    .sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0));
  if (danger.length > 0) {
    const top = danger[0]!;
    return {
      mood: 'worried',
      focus: top,
      line: `${top.label} chỉ còn ${formatVND(Math.max(0, top.remaining ?? 0))}. Chậm lại chút nha.`,
    };
  }

  const streak = input.streakDays ?? 0;
  if (streak > 0 && streak >= (input.celebrateFrom ?? CELEBRATE_MIN_STREAK)) {
    return { mood: 'celebrate', focus: null, line: `${streak} ngày liền chi đúng mục tiêu. Giữ phong độ nhé!` };
  }

  if (input.totalLimit !== undefined && input.totalSpent !== undefined && input.totalLimit > 0) {
    const left = Math.max(0, input.totalLimit - input.totalSpent);
    return { mood: 'calm', focus: null, line: `Mọi thứ vẫn xanh, tháng này còn ${formatVND(left)}.` };
  }
  // Chưa đặt hạn mức nào: không có gì để "xanh", Ví mời đặt ngân sách thay vì trấn an sai.
  if (cats.length === 0) return { mood: 'calm', focus: null, line: 'Chưa có ngân sách tháng này. Đặt hạn mức để mình canh giúp nhé!' };
  return { mood: 'calm', focus: null, line: 'Mọi thứ vẫn xanh. Thong thả nhé!' };
}
