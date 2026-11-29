import {
  CATEGORY_LABELS,
  formatVND,
  PRIORITY_LABELS,
  type ChatIntent,
  type DefaultCategoryKey,
  type RecommendationCard,
} from '@app/shared';
import { z } from 'zod';
import type { FinanceContext } from '../chat/context';
import { recommendationReply } from '../chat/recommendReply';
import type { Repo } from '../data/types';
import { OUT_OF_SCOPE_REPLY } from '../llm/prompts';
import type { LlmToolSpec } from '../llm/types';
import { normalizeVN } from '../lib/text';
import { addDays, daysLeftInMonth, firstDayOfMonth, formatTimeVN } from '../lib/time';
import { buildCategoryViews } from '../services/budget';
import { suggestReallocation } from '../services/reallocation';

/**
 * Bộ tool của trợ lý. Nguyên tắc (ADR-003):
 * - Mọi con số do CODE tính ở đây; model chỉ chọn tool và diễn đạt lại.
 * - Tool chỉ ĐỌC dữ liệu của chính user đang đăng nhập (userId lấy từ JWT, không bao giờ từ model).
 *   Thao tác ghi (thêm giao dịch, áp dụng tái phân bổ) vẫn do người dùng bấm trong app.
 * - Không trả merchant/mô tả giao dịch cho model (BRIEF mục 4: không gửi merchant tới LLM).
 * - Mỗi kết quả khai báo `amounts`: các số tiền model được phép nhắc lại (number guard).
 */

export interface ToolEnv {
  repo: Repo;
  userId: string;
  ctx: FinanceContext;
}

export type ToolKind = 'finance' | 'recommendation' | 'out_of_scope';

export interface ToolOutcome {
  /** JSON gửi lại cho model. */
  content: string;
  /** Số tiền model được phép nói lại. */
  amounts: number[];
  /** Tool kết thúc lượt chat bằng câu trả lời tất định (không cần model diễn đạt). */
  final?: { reply: string; cards: RecommendationCard[] | null; intent: ChatIntent };
}

export interface AgentTool<A = unknown> {
  name: string;
  description: string;
  kind: ToolKind;
  schema: z.ZodType<A>;
  run(args: A, env: ToolEnv): Promise<ToolOutcome> | ToolOutcome;
}

const money = (v: number) => formatVND(v);
const json = (v: unknown) => JSON.stringify(v);

class ToolInputError extends Error {}

/** Nhận key ("food"), nhãn có/không dấu ("ăn uống", "an uong") hoặc key custom_*. */
function resolveCategory(ctx: FinanceContext, input: string) {
  const raw = input.trim();
  const n = normalizeVN(raw);
  const cat = ctx.categories.find((c) => c.key === raw || normalizeVN(c.label) === n);
  if (!cat) {
    throw new ToolInputError(
      `Không có danh mục "${input}". Danh mục hiện có: ${ctx.categories.map((c) => `${c.key} (${c.label})`).join(', ')}`,
    );
  }
  return cat;
}

const categoryArg = z
  .string()
  .min(1)
  .describe(
    `Key danh mục (${Object.keys(CATEGORY_LABELS).join(', ')} hoặc custom_*) hoặc tên tiếng Việt như "Ăn uống".`,
  );

const amountArg = z.number().int().positive().max(1_000_000_000);

function categoryState(c: FinanceContext['categories'][number], daysLeft: number) {
  if (c.limit === null) {
    return { amounts: [c.spent], view: { danh_muc: c.label, da_chi: money(c.spent), ngan_sach: 'chưa đặt' } };
  }
  const rem = c.remaining ?? 0;
  return {
    amounts: [c.limit, c.spent, Math.abs(rem), c.perDayLeft ?? 0],
    view: {
      danh_muc: c.label,
      uu_tien: PRIORITY_LABELS[c.priority],
      ngan_sach: money(c.limit),
      da_chi: money(c.spent),
      ...(rem < 0 ? { vuot: money(-rem) } : { con_lai: money(rem), moi_ngay: money(c.perDayLeft ?? 0) }),
      phan_tram_da_dung: c.pct === null ? null : Math.round(c.pct * 100),
      so_ngay_con_lai: daysLeft,
    },
  };
}

// ───────────────────────── Tool definitions ─────────────────────────

const getBudgetOverview: AgentTool<Record<string, never>> = {
  name: 'get_budget_overview',
  kind: 'finance',
  description:
    'Tổng quan ngân sách tháng này: tổng của TẤT CẢ danh mục (ngân sách, đã chi, còn lại), số ngày còn lại, danh mục chi nhiều nhất, danh mục đang vượt/sắp hết, và số liệu từng danh mục. Dùng cho câu hỏi chung hoặc so sánh nhiều danh mục; hỏi riêng một danh mục thì dùng get_category_status.',
  schema: z.object({}).strict(),
  run(_args, { ctx }) {
    const over = ctx.categories.filter((c) => c.remaining !== null && c.remaining < 0);
    const near = ctx.categories.filter((c) => c.pct !== null && c.pct >= 0.9 && (c.remaining ?? 0) >= 0);
    return {
      amounts: [
        ctx.totalLimit,
        ctx.totalSpent,
        Math.abs(ctx.totalRemaining),
        ...(ctx.top ? [ctx.top.spent] : []),
        ...ctx.categories.flatMap((c) => categoryState(c, ctx.daysLeft).amounts),
      ],
      // Tên trường ghi rõ "tat_ca_danh_muc" để model không gán số tổng cho một danh mục.
      content: json({
        thang: ctx.month,
        hom_nay: ctx.today,
        so_ngay_con_lai: ctx.daysLeft,
        tong_ngan_sach_tat_ca_danh_muc: money(ctx.totalLimit),
        tong_da_chi_tat_ca_danh_muc: money(ctx.totalSpent),
        ...(ctx.totalRemaining < 0
          ? { tong_vuot_tat_ca_danh_muc: money(-ctx.totalRemaining) }
          : { tong_con_lai_tat_ca_danh_muc: money(ctx.totalRemaining) }),
        chi_nhieu_nhat: ctx.top ? { danh_muc: ctx.top.label, da_chi: money(ctx.top.spent) } : null,
        dang_vuot: over.map((c) => c.label),
        sap_het: near.map((c) => c.label),
        tung_danh_muc: ctx.categories.map((c) => {
          const { so_ngay_con_lai: _d, ...v } = categoryState(c, ctx.daysLeft).view as Record<string, unknown>;
          return v;
        }),
      }),
    };
  },
};

const getCategoryStatus: AgentTool<{ category: string }> = {
  name: 'get_category_status',
  kind: 'finance',
  description:
    'Chi tiết một danh mục tháng này: ngân sách, đã chi, còn lại hoặc số tiền vượt, mức chi mỗi ngày còn lại, mức ưu tiên.',
  schema: z.object({ category: categoryArg }).strict(),
  run({ category }, { ctx }) {
    const s = categoryState(resolveCategory(ctx, category), ctx.daysLeft);
    return { amounts: s.amounts, content: json(s.view) };
  },
};

const PERIODS = { today: 'hôm nay', '7d': '7 ngày qua', month: 'tháng này' } as const;

const getSpending: AgentTool<{ period: keyof typeof PERIODS; category?: string }> = {
  name: 'get_spending',
  kind: 'finance',
  description:
    'Tổng chi tiêu theo khoảng thời gian (hôm nay, 7 ngày qua, tháng này), chia theo danh mục. Có thể lọc 1 danh mục.',
  schema: z
    .object({
      period: z.enum(['today', '7d', 'month']),
      category: categoryArg.optional(),
    })
    .strict(),
  async run({ period, category }, { repo, userId, ctx }) {
    const from = period === 'today' ? ctx.today : period === '7d' ? addDays(ctx.today, -6) : firstDayOfMonth(ctx.month);
    const filterKey = category ? resolveCategory(ctx, category).key : null;
    const txns = (await repo.listTransactions(userId, from, ctx.today)).filter(
      (t) => !t.isIncome && (!filterKey || t.category === filterKey),
    );
    const byCat = new Map<string, number>();
    for (const t of txns) byCat.set(t.category, (byCat.get(t.category) ?? 0) + t.amount);
    const total = [...byCat.values()].reduce((s, v) => s + v, 0);
    const label = (k: string) => ctx.categories.find((c) => c.key === k)?.label ?? CATEGORY_LABELS[k as DefaultCategoryKey] ?? k;
    const rows = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
    return {
      amounts: [total, ...rows.map(([, v]) => v)],
      content: json({
        khoang: PERIODS[period],
        tu_ngay: from,
        den_ngay: ctx.today,
        so_giao_dich: txns.length,
        tong_chi: money(total),
        theo_danh_muc: rows.map(([k, v]) => ({ danh_muc: label(k), da_chi: money(v) })),
      }),
    };
  },
};

const listTransactions: AgentTool<{ category?: string; limit?: number }> = {
  name: 'list_recent_transactions',
  kind: 'finance',
  description: 'Các giao dịch chi gần nhất tháng này (ngày, danh mục, số tiền). Không có tên cửa hàng.',
  schema: z
    .object({
      category: categoryArg.optional(),
      limit: z.number().int().min(1).max(10).optional(),
    })
    .strict(),
  async run({ category, limit = 5 }, { repo, userId, ctx }) {
    const key = category ? resolveCategory(ctx, category).key : null;
    const txns = (await repo.listTransactions(userId, firstDayOfMonth(ctx.month), ctx.today))
      .filter((t) => !t.isIncome && (!key || t.category === key))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, limit);
    const label = (k: string) => ctx.categories.find((c) => c.key === k)?.label ?? k;
    return {
      amounts: txns.map((t) => t.amount),
      content: json({ giao_dich: txns.map((t) => ({ ngay: t.date, danh_muc: label(t.category), so_tien: money(t.amount) })) }),
    };
  },
};

const simulateSpending: AgentTool<{ category: string; amount: number }> = {
  name: 'simulate_spending',
  kind: 'finance',
  description:
    'Tính thử: nếu chi thêm một khoản vào danh mục thì còn lại bao nhiêu / vượt bao nhiêu, và mỗi ngày còn bao nhiêu. Dùng cho câu "nếu tiêu X thì còn bao nhiêu". Không ghi giao dịch.',
  schema: z.object({ category: categoryArg, amount: amountArg }).strict(),
  run({ category, amount }, { ctx }) {
    const c = resolveCategory(ctx, category);
    if (c.limit === null) {
      return { amounts: [amount, c.spent + amount], content: json({ danh_muc: c.label, ngan_sach: 'chưa đặt', da_chi_sau: money(c.spent + amount) }) };
    }
    const after = (c.remaining ?? 0) - amount;
    const days = daysLeftInMonth(ctx.today);
    const perDay = after > 0 ? Math.floor(after / days / 1000) * 1000 : 0;
    return {
      amounts: [amount, c.limit, c.spent + amount, Math.abs(after), perDay, Math.abs(c.remaining ?? 0)],
      content: json({
        danh_muc: c.label,
        chi_them: money(amount),
        ngan_sach: money(c.limit),
        da_chi_sau: money(c.spent + amount),
        ...(after < 0 ? { se_vuot: money(-after) } : { con_lai_sau: money(after), moi_ngay_sau: money(perDay) }),
        so_ngay_con_lai: days,
      }),
    };
  },
};

const suggestReallocationTool: AgentTool<{ category: string }> = {
  name: 'suggest_reallocation',
  kind: 'finance',
  description:
    'Gợi ý chuyển ngân sách từ danh mục còn dư sang danh mục đang VƯỢT (tối đa 3 phương án, ưu tiên thấp trước). Chỉ gợi ý; người dùng tự bấm áp dụng trong app.',
  schema: z.object({ category: categoryArg }).strict(),
  async run({ category }, { repo, userId, ctx }) {
    const c = resolveCategory(ctx, category);
    const [budgets, txns] = await Promise.all([
      repo.listBudgets(userId, ctx.month),
      repo.listTransactions(userId, firstDayOfMonth(ctx.month), ctx.today),
    ]);
    const r = suggestReallocation(buildCategoryViews(budgets, txns), c.key);
    if (r.excess === 0) {
      return { amounts: [], content: json({ danh_muc: c.label, dang_vuot: false, ghi_chu: 'Danh mục chưa vượt, chưa cần tái phân bổ.' }) };
    }
    return {
      amounts: [r.excess, ...r.suggestions.flatMap((s) => [s.transferAmount, s.fromRemainingAfter, s.transferAmount + s.fromRemainingAfter])],
      content: json({
        danh_muc: c.label,
        vuot: money(r.excess),
        het_nguon: r.noSource,
        phuong_an: r.suggestions.map((s) => ({
          tu: s.fromLabel,
          uu_tien_nguon: PRIORITY_LABELS[s.fromPriority],
          chuyen: money(s.transferAmount),
          nguon_con_lai_sau: money(s.fromRemainingAfter),
        })),
        ghi_chu: 'Người dùng bấm "Áp dụng" trên thẻ cảnh báo để chuyển.',
      }),
    };
  },
};

const getReallocationHistory: AgentTool<{ limit?: number }> = {
  name: 'get_reallocation_history',
  kind: 'finance',
  description: 'Các lần tái phân bổ ngân sách gần nhất: từ danh mục nào sang danh mục nào, bao nhiêu, lúc mấy giờ.',
  schema: z.object({ limit: z.number().int().min(1).max(5).optional() }).strict(),
  async run({ limit = 3 }, { repo, userId, ctx }) {
    const rows = await repo.listReallocations(userId, limit);
    const label = (k: string) => ctx.categories.find((c) => c.key === k)?.label ?? k;
    return {
      amounts: rows.map((r) => r.amount),
      content: json({
        lan_tai_phan_bo: rows.map((r) => ({ tu: label(r.fromCategory), sang: label(r.toCategory), so_tien: money(r.amount), luc: formatTimeVN(r.appliedAt) })),
      }),
    };
  },
};

const findRecommendations: AgentTool<{ kind: 'food' | 'grocery' | 'product'; budget?: number; query?: string }> = {
  name: 'find_recommendations',
  kind: 'recommendation',
  description:
    'Gợi ý món ăn/quán (food), combo đi chợ nấu ăn (grocery) hoặc sản phẩm mua sắm (product) vừa ngân sách, kèm thẻ mở app đối tác. Gọi khi người dùng hỏi nên ăn/mua/nấu gì. budget = số tiền người dùng nêu (VND); không nêu thì bỏ trống để hệ thống tự tính theo phần còn lại. Tool này tự trả lời người dùng, không cần viết thêm.',
  schema: z
    .object({
      kind: z.enum(['food', 'grocery', 'product']),
      budget: amountArg.optional(),
      query: z.string().max(100).optional().describe('Món/sản phẩm người dùng nhắc tới, ví dụ "phở", "kem chống nắng".'),
    })
    .strict(),
  run({ kind, budget, query }, { ctx }) {
    const r = recommendationReply(
      ctx,
      { intent: 'recommendation_query', intentType: kind, maxBudget: budget ?? null, categoryHint: kind === 'food' ? 'food' : 'shopping', topic: null, source: 'llm' },
      query ?? '',
    );
    const cards = r.cards.length > 0 ? r.cards : null;
    return {
      amounts: [r.budget],
      content: json({ so_the: r.cards.length }),
      final: { reply: r.reply, cards, intent: 'recommendation_query' },
    };
  },
};

const declineOutOfScope: AgentTool<Record<string, never>> = {
  name: 'decline_out_of_scope',
  kind: 'out_of_scope',
  description:
    'Gọi khi câu hỏi KHÔNG liên quan tới ngân sách, chi tiêu hay gợi ý mua sắm/ăn uống (thời tiết, tin tức, code, tán gẫu…). Tool tự trả lời từ chối lịch sự.',
  schema: z.object({}).strict(),
  run() {
    return { amounts: [], content: json({ ok: true }), final: { reply: OUT_OF_SCOPE_REPLY, cards: null, intent: 'out_of_scope' } };
  },
};

export const AGENT_TOOLS: AgentTool<any>[] = [
  getBudgetOverview,
  getCategoryStatus,
  getSpending,
  listTransactions,
  simulateSpending,
  suggestReallocationTool,
  getReallocationHistory,
  findRecommendations,
  declineOutOfScope,
];

export function toolSpecs(tools: AgentTool<any>[] = AGENT_TOOLS): LlmToolSpec[] {
  return tools.map((t) => {
    const { $schema: _ignored, ...parameters } = z.toJSONSchema(t.schema) as Record<string, unknown>;
    return { name: t.name, description: t.description, parameters };
  });
}

/** Chạy 1 tool call: validate input bằng zod; lỗi input trả về cho model sửa thay vì ném. */
export async function runTool(
  name: string,
  args: unknown,
  env: ToolEnv,
  tools: AgentTool<any>[] = AGENT_TOOLS,
): Promise<ToolOutcome & { ok: boolean; kind: ToolKind | null }> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { ok: false, kind: null, amounts: [], content: json({ error: `Không có tool ${name}` }) };
  const parsed = tool.schema.safeParse(args ?? {});
  if (!parsed.success) {
    return { ok: false, kind: tool.kind, amounts: [], content: json({ error: `Tham số không hợp lệ: ${z.prettifyError(parsed.error)}` }) };
  }
  try {
    return { ok: true, kind: tool.kind, ...(await tool.run(parsed.data, env)) };
  } catch (err) {
    if (err instanceof ToolInputError) return { ok: false, kind: tool.kind, amounts: [], content: json({ error: err.message }) };
    throw err;
  }
}
