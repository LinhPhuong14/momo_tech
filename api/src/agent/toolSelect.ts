import { classifyHeuristic } from '../llm/intent';
import type { LlmMessage } from '../llm/types';
import { normalizeVN } from '../lib/text';
import type { AgentTool } from './tools';

/**
 * Chọn bộ tool gửi cho model theo câu hỏi, thay vì gửi cả ~30 tool mỗi bước.
 *
 * Mô tả tool chiếm phần lớn đầu vào của mỗi lượt gọi model (khoảng 22.000 ký tự cho cả bộ, gửi lại ở mọi bước của vòng
 * tool-use), và danh sách dài làm model dễ chọn nhầm. Bộ chọn này chỉ thu hẹp khi chắc: luôn giữ nhóm CORE (số dư, một
 * danh mục, mức chi mỗi ngày, đổi hạn mức, hướng dẫn, từ chối) rồi thêm các nhóm có từ khoá trong câu hiện tại hoặc câu
 * hỏi ngay trước (lượt nối tiếp như "còn tuần sau?" dùng lại nhóm của câu trước). Câu không khớp nhóm nào mà cũng không
 * nhận ra là câu hỏi tài chính → gửi cả bộ như trước, để model tự hiểu.
 *
 * Thứ tự tool luôn theo AGENT_TOOLS, nên hai câu chọn cùng nhóm gửi đúng cùng một khối mô tả (giữ được prompt cache).
 */

export const CORE_TOOLS = [
  'get_budget_overview',
  'get_category_status',
  'get_safe_to_spend',
  'propose_budget_change',
  'how_to_in_app',
  'decline_out_of_scope',
] as const;

interface ToolGroup {
  id: string;
  tools: string[];
  re: RegExp;
}

/** Từ khoá trên chữ đã bỏ dấu (normalizeVN). Khớp thừa chỉ làm gửi thêm tool, khớp thiếu mới làm mất tool cần dùng. */
export const TOOL_GROUPS: ToolGroup[] = [
  {
    id: 'time',
    tools: ['get_spending', 'get_spending_plan'],
    re: /\b(hom nay|hom qua|hom kia|ngay mai|mai|tuan|cuoi tuan|thu (2|3|4|5|6|7|hai|ba|tu|nam|sau|bay)|chu nhat|ngay \d{1,2}|\d{1,2}\/\d{1,2}|tu ngay|den ngay|toi ngay|sang nay|trua nay|chieu nay|toi nay|toi qua|dem qua|moi ngay|tung ngay|da chi|da tieu|chi bao nhieu|tieu bao nhieu|chi het|tieu het|duoc chi|duoc tieu|chi duoc|tieu duoc|chi them|tieu them|plan|ke hoach chi|ke hoach tieu|phan bo)\b/,
  },
  {
    id: 'forecast',
    tools: ['simulate_spending', 'simulate_budget_change', 'forecast_month_end'],
    re: /\b(neu|gia su|gia dinh|thi sao|du bao|cuoi thang|cuoi ky|het thang|het ky|co vuot|vuot khong|du khong|co du|duoc khong|co nen|nen khong|anh huong|kip khong|tinh thu|thu tinh)\b/,
  },
  {
    id: 'analysis',
    tools: ['compare_with_last_month', 'get_spending_trend', 'frequency_vs_ticket', 'breakdown_by_weekday'],
    re: /\b(so voi|so sanh|thang truoc|ky truoc|thang \d{1,2}|xu huong|dao nay|gan day|tang|giam|vi sao|tai sao|sao .{0,20}(nhieu|vuot|cao|lo)|ly do|nguyen nhan|thu may|ngay nao|hay tieu|hay chi|thuong (tieu|chi)|bao nhieu lan|may lan)\b/,
  },
  {
    id: 'budget',
    tools: ['suggest_reallocation', 'get_reallocation_history', 'get_budget_proposal', 'simulate_budget_change', 'get_spending_trend'],
    re: /\b(chuyen|bu|lay (tien|bot|tu)|dat lai|nen dat|thang sau|ky sau|phuong an|ap dung|du phong|tang|giam|nang|ha (han muc|ngan sach|xuong)|bot|cat|tai phan bo|hoan tac)\b/,
  },
  {
    id: 'savings',
    tools: ['plan_savings_goal'],
    re: /\b(de danh|tiet kiem|danh ra|muc tieu|du tru|de mua|gom tien|quy)\b/,
  },
  {
    id: 'recommendation',
    tools: ['find_recommendations', 'plan_meals', 'search_catalog'],
    re: /\b(an gi|mua gi|nau gi|uong gi|goi y|nen an|nen mua|an o dau|mua o dau|quan|mon|di cho|qua tang|san pham|re hon|dat hon|tam \d+|ke hoach|thuc don|bua|an uong (ca|mot|1) ngay|ca ngay|doi mon|mon khac|cay|plan (an|uong|bua|di cho|nau|thuc don|com)|an uong (ngay mai|mai|hom nay|tuan)|tu nau|nau o nha)\b/,
  },
  {
    id: 'streak',
    tools: ['get_streak_status', 'get_challenge', 'get_group_status'],
    re: /\b(streak|chuoi|huy hieu|moc|thu thach|nhom|ban be|thu nuoi|pet|xu(?! huong)|giu chuoi|muc tieu ngay)\b/,
  },
  {
    id: 'transactions',
    tools: ['list_recent_transactions', 'propose_transactions', 'propose_transaction_edit'],
    re: /\b(giao dich|khoan|lich su|vua (chi|mua|tra|ghi|an|uong)|ghi|luu|nhap|xoa|sua|lan cuoi|gan nhat|gan day|luc nay|hoi nay|nay (an|uong|mua|chi|do|di|tra))\b/,
  },
  {
    id: 'external',
    tools: ['get_exchange_rate', 'web_search', 'get_spending_trend'],
    re: /\b(ty gia|usd|eur|euro|do la|dola|yen|won|baht|bat thai|nhan dan te|te trung|sgd|ngoai te|quy doi|doi ra|doi tien|tien viet|gia xang|xang dau|gia dien|gia nuoc|lai suat|cpi|lam phat|gia vang|gia ca|thi truong)\b/,
  },
  {
    id: 'memory',
    tools: ['remember_note'],
    re: /\b(ghi nho|hay nho|nho (giup|gium|dum|ho|la|rang|nhe|nha|cho|gi|duoc)|dung quen|luu y|quen (di|het|chuyen|dieu|viec|cai))\b/,
  },
];

export interface ToolSelection {
  tools: AgentTool<any>[];
  /** Nhóm đã chọn (để ghi log); null = gửi cả bộ. */
  groups: string[] | null;
}

function groupsOf(text: string): Set<string> {
  const n = normalizeVN(text).replace(/[!?.,…]+$/g, '').trim();
  return new Set(TOOL_GROUPS.filter((g) => g.re.test(n)).map((g) => g.id));
}

export function selectTools(message: string, history: LlmMessage[], available: AgentTool<any>[]): ToolSelection {
  const groups = groupsOf(message);
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  if (lastUser) for (const g of groupsOf(lastUser.content)) groups.add(g);
  const intent = classifyHeuristic(message).intent;
  if (intent === 'recommendation_query') groups.add('recommendation');
  // Không nhận ra là câu tài chính, không khớp nhóm nào: chưa chắc cần gì nên để model thấy cả bộ.
  if (groups.size === 0 && intent === 'out_of_scope') return { tools: available, groups: null };

  const keep = new Set<string>(CORE_TOOLS);
  for (const g of TOOL_GROUPS) if (groups.has(g.id)) g.tools.forEach((t) => keep.add(t));
  const tools = available.filter((t) => keep.has(t.name));
  if (tools.length >= available.length) return { tools: available, groups: null };
  return { tools, groups: TOOL_GROUPS.filter((g) => groups.has(g.id)).map((g) => g.id) };
}
