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
  get_spending_plan: 'Đang chia mức chi theo từng ngày',
  list_recent_transactions: 'Đang xem giao dịch gần đây',
  simulate_spending: (l) => `Đang tính thử khoản chi${l ? ` cho ${l}` : ''}`,
  simulate_budget_change: (l) => `Đang tính thử ngân sách mới${l ? ` cho ${l}` : ''}`,
  suggest_reallocation: 'Đang tìm nguồn để cân lại ngân sách',
  get_reallocation_history: 'Đang xem lịch sử chuyển tiền giữa các mục',
  get_safe_to_spend: 'Đang tính mức chi an toàn mỗi ngày',
  compare_with_last_month: 'Đang so với cùng tháng trước',
  forecast_month_end: 'Đang dự báo tới cuối tháng',
  frequency_vs_ticket: (l) => `Đang tách nguyên nhân chi tăng${l ? ` của ${l}` : ''}`,
  breakdown_by_weekday: 'Đang xem chi theo thứ trong tuần',
  plan_savings_goal: 'Đang lập phương án để dành',
  propose_budget_change: 'Đang soạn thay đổi ngân sách để bạn xem trước',
  propose_transactions: 'Đang soạn khoản chi để bạn xem lại',
  propose_transaction_edit: 'Đang tìm khoản chi cần sửa',
  get_streak_status: 'Đang xem chuỗi ngày',
  get_spending_trend: 'Đang xem xu hướng chi tiêu',
  get_challenge: 'Đang xem thử thách tuần',
  get_group_status: 'Đang xem chuỗi chung của nhóm',
  get_exchange_rate: 'Đang lấy tỷ giá mới nhất',
  web_search: 'Đang tìm thông tin mới nhất từ nguồn tin cậy',
  find_recommendations: 'Đang tìm gợi ý vừa ngân sách',
  plan_meals: 'Đang lên kế hoạch ba bữa vừa ngân sách',
  search_catalog: 'Đang tìm trong danh sách sản phẩm',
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
/**
 * Stream câu trả lời của model mà vẫn chặn số bịa:
 * - phần câu CHƯA có chữ số được đẩy ra theo từng từ ngay khi model viết (mượt như đang gõ);
 * - câu có chữ số thì giữ phần còn lại tới hết câu, kiểm cả câu bằng numberGuard rồi mới đẩy;
 * - mỗi lần đẩy đều kiểm vi phạm (từ cấm, lộ tên tool) trên phần đã có của câu.
 * Vi phạm hoặc số không có trong dữ liệu → dừng (blocked); agent gửi 'reset' và thay bằng câu trả lời an toàn.
 */
export class GuardedStreamer {
  /** Phần của câu hiện tại đã đẩy ra. */
  private sent = '';
  /** Phần của câu hiện tại chưa đẩy. */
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
      const rest = this.buf.slice(0, m.index + 1);
      this.buf = this.buf.slice(m.index + 1);
      if (!this.flush(rest, true)) return;
    }
    // Câu đang viết dở: chưa có chữ số thì đẩy các từ đã trọn (tới khoảng trắng cuối).
    if (!/\d/.test(this.sent + this.buf)) {
      const cut = this.buf.search(/\s\S*$/);
      if (cut > 0) {
        const words = this.buf.slice(0, cut);
        this.buf = this.buf.slice(cut);
        this.flush(words, false);
      }
    }
  }

  /** Phần còn lại khi model nói xong. */
  end() {
    if (!this.enabled || this.blocked) return;
    if (this.buf.trim() || this.sent) this.flush(this.buf, true);
    this.buf = '';
  }

  /** Đẩy `text` (phần tiếp theo của câu hiện tại); `done` = hết câu thì kiểm cả câu. */
  private flush(text: string, done: boolean): boolean {
    const sentence = this.sent + text;
    if (sentence.trim()) {
      if ((done && !checkNumbers(sentence, this.allowed()).ok) || hardViolation(sentence, this.toolNames)) {
        this.blocked = true;
        return false;
      }
    }
    if (text) {
      this.emit(text);
      if (text.trim()) this.emitted++;
    }
    this.sent = done ? '' : sentence;
    return true;
  }
}

/** Vi phạm kiểm được trên một câu riêng lẻ (not_vietnamese cần cả câu trả lời nên để bước duyệt cuối). */
function hardViolation(s: string, toolNames: string[]): boolean {
  const v = outputViolation(s, toolNames);
  return v !== null && v !== 'not_vietnamese';
}
