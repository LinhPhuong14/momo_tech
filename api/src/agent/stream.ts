import { checkNumbers } from '../llm/numberGuard';
import { normalizeVN } from '../lib/text';
import { outputViolation, safeLabel } from './policy';
import type { ToolEnv } from './tools';

/** Sự kiện của một lượt chat khi stream (SSE): caption tiến trình, đoạn chữ đã kiểm, xoá phần đã hiện. */
export type AgentEvent =
  | { type: 'status'; text: string }
  | { type: 'delta'; text: string }
  | { type: 'reset' };

const CAPTIONS: Record<string, string | ((label: string | null) => string)> = {
  get_budget_overview: 'Đang xem tổng quan ngân sách',
  get_category_status: (l) => `Đang xem ngân sách ${l ?? 'danh mục'}`,
  get_spending: 'Đang cộng các khoản chi',
  list_recent_transactions: 'Đang xem giao dịch gần đây',
  simulate_spending: (l) => `Đang tính thử khoản chi${l ? ` cho ${l}` : ''}`,
  simulate_budget_change: (l) => `Đang tính thử hạn mức mới${l ? ` cho ${l}` : ''}`,
  suggest_reallocation: 'Đang tìm nguồn để cân lại ngân sách',
  get_reallocation_history: 'Đang xem lịch sử tái phân bổ',
  get_safe_to_spend: 'Đang tính mức chi an toàn mỗi ngày',
  compare_with_last_month: 'Đang so với cùng kỳ trước',
  forecast_month_end: 'Đang dự báo tới cuối kỳ',
  frequency_vs_ticket: (l) => `Đang tách nguyên nhân chi tăng${l ? ` của ${l}` : ''}`,
  breakdown_by_weekday: 'Đang xem chi theo thứ trong tuần',
  plan_savings_goal: 'Đang lập phương án để dành',
  propose_budget_change: 'Đang soạn thay đổi ngân sách để bạn xem trước',
  get_streak_status: 'Đang xem streak',
  get_spending_trend: 'Đang xem xu hướng chi tiêu',
  get_challenge: 'Đang xem thử thách tuần',
  get_group_status: 'Đang xem chuỗi chung của nhóm',
  get_exchange_rate: 'Đang lấy tỷ giá mới nhất',
  web_search: 'Đang tìm thông tin mới nhất từ nguồn tin cậy',
  find_recommendations: 'Đang tìm gợi ý vừa ngân sách',
};

/** Caption cho một tool call; null với tool tự trả lời ngay (hướng dẫn, từ chối). Không đưa tham số thô ra ngoài. */
export function toolCaption(name: string, args: unknown, env: Pick<ToolEnv, 'ctx'>): string | null {
  const c = CAPTIONS[name];
  if (!c) return null;
  if (typeof c === 'string') return `${c}…`;
  const raw = args && typeof args === 'object' && 'category' in args ? String((args as { category: unknown }).category ?? '') : '';
  const n = normalizeVN(raw);
  const cat = raw ? env.ctx.categories.find((x) => x.key === raw || normalizeVN(x.label) === n) : undefined;
  return `${c(cat ? safeLabel(cat.label) : null)}…`;
}

/**
 * Stream câu trả lời cuối theo từng câu, MỖI CÂU phải qua number guard và kiểm tra đầu ra trước khi hiện. Gặp câu không
 * qua thì dừng hiện (câu trả lời đầy đủ vẫn được duyệt lại ở cuối; agent có thể sửa hoặc lui về câu mẫu và gửi `reset`).
 */
export class GuardedStreamer {
  private buf = '';
  emitted = 0;
  blocked = false;

  constructor(
    private allowed: () => number[],
    private toolNames: string[],
    private emit: (text: string) => void,
    private enabled: boolean,
  ) {}

  push(delta: string) {
    if (!this.enabled || this.blocked) return;
    this.buf += delta.replace(/[*#`]/g, '');
    // Câu kết thúc bằng . ! ? hoặc xuống dòng, theo sau là khoảng trắng (không cắt "240.000đ").
    let m: RegExpExecArray | null;
    while ((m = /[.!?…\n](?=\s)/.exec(this.buf))) {
      const sentence = this.buf.slice(0, m.index + 1);
      this.buf = this.buf.slice(m.index + 1);
      if (!this.flushSentence(sentence)) return;
    }
  }

  /** Phần còn lại khi model nói xong. */
  end() {
    if (!this.enabled || this.blocked || !this.buf.trim()) return;
    this.flushSentence(this.buf);
    this.buf = '';
  }

  private flushSentence(s: string): boolean {
    if (!s.trim()) {
      this.emit(s);
      return true;
    }
    if (!checkNumbers(s, this.allowed()).ok || hardViolation(s, this.toolNames)) {
      this.blocked = true;
      return false;
    }
    this.emit(s);
    this.emitted++;
    return true;
  }
}

/** Vi phạm kiểm được trên một câu riêng lẻ (not_vietnamese cần cả câu trả lời nên để bước duyệt cuối). */
function hardViolation(s: string, toolNames: string[]): boolean {
  const v = outputViolation(s, toolNames);
  return v !== null && v !== 'not_vietnamese';
}
