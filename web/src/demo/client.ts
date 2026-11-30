import {
  formatVND,
  PRIORITY_LABELS,
  type BudgetStatus,
  type CategoryBudgetView,
  type CategoryKey,
  type ChatResponse,
  type CreateTransactionResponse,
  type DashboardResponse,
  type ReallocationSuggestResponse,
} from '@app/shared';
import { api, NetworkError } from '../api';
import { monthVN } from './time';
import { DEMO_STREAK, SNAPSHOT } from './snapshot';

export type DemoAccount = 'demo1' | 'demo2';

/** Một nguồn dữ liệu cho màn demo: API thật, hoặc bản dựng sẵn khi API không phản hồi. */
export interface DemoClient {
  readonly offline: boolean;
  dashboard(): Promise<DashboardResponse>;
  addTransaction(amount: number, category: CategoryKey): Promise<CreateTransactionResponse>;
  suggest(category: CategoryKey): Promise<ReallocationSuggestResponse>;
  apply(from: CategoryKey, to: CategoryKey, amount: number): Promise<void>;
  dismiss(category: CategoryKey): Promise<void>;
  reset(): Promise<void>;
  /** pendingProposalId: đề xuất đổi ngân sách còn mở ở tin ngay trước (câu "đồng ý" sẽ xác nhận nó). */
  chat(message: string, sessionId: string, pendingProposalId?: string): Promise<ChatResponse>;
  /** Số ngày streak (null = không có), mốc đầu trong thang của người dùng, và mốc vừa đạt để ăn mừng. */
  streak(): Promise<{ count: number | null; celebrateFrom: number | null; justEarned: number | null }>;
}

/** Đăng nhập bản sao riêng của seed; API lỗi mạng → dùng bản dựng sẵn. */
export async function connect(account: DemoAccount): Promise<DemoClient> {
  try {
    await api.demoClone(account).catch(async (e) => {
      if (e instanceof NetworkError) throw e;
      return api.demoLogin(account); // DEMO_MODE tắt clone → dùng tài khoản chung
    });
    const first = await api.dashboard();
    return onlineClient(first);
  } catch (e) {
    if (e instanceof NetworkError) return offlineClient(account);
    throw e;
  }
}

function onlineClient(first: DashboardResponse): DemoClient {
  let cached: DashboardResponse | null = first;
  return {
    offline: false,
    async dashboard() {
      if (cached) {
        const c = cached;
        cached = null;
        return c;
      }
      return api.dashboard();
    },
    addTransaction: (amount, category) => api.addTransaction(amount, category),
    suggest: (category) => api.suggest(category),
    apply: async (from, to, amount) => void (await api.apply(from, to, amount)),
    dismiss: async (category) => void (await api.dismiss(category)),
    reset: async () => void (await api.reset()),
    chat: (message, sessionId, pendingProposalId) => api.chat(message, sessionId, pendingProposalId),
    async streak() {
      try {
        const s = await api.streak();
        const top = s.badges.filter((b) => s.just_earned.includes(b.code)).sort((a, b) => b.days - a.days)[0];
        return { count: s.streak_count, celebrateFrom: s.milestones[0] ?? null, justEarned: top?.days ?? null };
      } catch {
        return { count: null, celebrateFrom: null, justEarned: null }; // streak lỗi không làm hỏng màn demo
      }
    },
  };
}

// ───────── Bản dựng sẵn (chạy hoàn toàn trong trình duyệt) ─────────
// Quy tắc chép từ api/src/services (budget.statusOf, reallocation.*). API đổi quy tắc thì sửa cả đây.

function statusOf(spent: number, limit: number | null): BudgetStatus {
  if (limit === null) return 'none';
  if (limit <= 0) return spent > 0 ? 'over' : 'green';
  if (spent > limit) return 'over';
  const pct = spent / limit;
  return pct >= 0.9 ? 'danger' : pct >= 0.7 ? 'warning' : 'green';
}
const RANK: Record<BudgetStatus, number> = { over: 0, danger: 1, warning: 2, green: 3, none: 4 };

function offlineClient(account: DemoAccount): DemoClient {
  // Bản dựng sẵn không tính streak theo giao dịch: giữ số của seed (demo2: 6 ngày).
  let cats: CategoryBudgetView[] = structuredClone(SNAPSHOT[account].categories);
  const alerted = new Set<string>();

  const view = (): DashboardResponse => {
    cats = cats
      .map((c) => {
        const remaining = c.limit === null ? null : c.limit - c.spent;
        const pct = c.limit ? Math.round((c.spent / c.limit) * 1000) / 1000 : c.limit === null ? null : 0;
        return { ...c, remaining, pct, status: statusOf(c.spent, c.limit) };
      })
      .sort((a, b) => RANK[a.status] - RANK[b.status] || (b.pct ?? 0) - (a.pct ?? 0));
    return {
      month: monthVN(),
      totalLimit: cats.reduce((s, c) => s + (c.limit ?? 0), 0),
      totalSpent: cats.reduce((s, c) => s + c.spent, 0),
      categories: structuredClone(cats),
    };
  };
  const find = (k: CategoryKey) => cats.find((c) => c.key === k);

  return {
    offline: true,
    async dashboard() {
      return view();
    },
    async addTransaction(amount, category) {
      const c = find(category);
      if (!c) throw new Error('Danh mục không hợp lệ');
      c.spent += amount;
      view();
      const v = find(category)!;
      let alert: CreateTransactionResponse['alert'] = null;
      if (v.limit !== null && v.limit > 0) {
        const level = v.spent > v.limit ? 'over' : v.spent / v.limit >= 0.9 ? 'near' : null;
        const key = `${v.key}|${level}|${v.limit}`;
        if (level && !alerted.has(key)) {
          alerted.add(key);
          const remaining = v.limit - v.spent;
          const excess = Math.max(0, -remaining);
          v.hasAlert = true;
          alert = {
            category: v.key,
            label: v.label,
            level,
            spent: v.spent,
            limit: v.limit,
            remaining,
            excess,
            message: level === 'over' ? `${v.label} vượt ngân sách ${formatVND(excess)}` : `Ngân sách ${v.label} còn lại ${formatVND(remaining)}`,
          };
        }
      }
      return { transaction: { id: crypto.randomUUID(), amount, category, date: '' }, alert };
    },
    async suggest(category) {
      view();
      const target = find(category);
      const excess = target && target.limit !== null ? Math.max(0, target.spent - target.limit) : 0;
      const withRoom = cats.filter((v) => v.key !== category && (v.remaining ?? 0) > 0);
      const preferred = withRoom.filter((v) => v.priority < 3);
      const pool = (preferred.length > 0 ? preferred : withRoom).sort(
        (a, b) => a.priority - b.priority || (b.remaining ?? 0) - (a.remaining ?? 0),
      );
      const suggestions =
        excess === 0 || !target
          ? []
          : pool.slice(0, 3).map((src) => {
              const remaining = src.remaining ?? 0;
              const transfer = Math.min(remaining, excess);
              const partial = transfer < remaining ? '' : ' (dùng hết phần dư)';
              return {
                fromCategory: src.key,
                fromLabel: src.label,
                toCategory: target.key,
                toLabel: target.label,
                transferAmount: transfer,
                fromRemainingAfter: remaining - transfer,
                fromPriority: src.priority,
                explanation: `${src.label} còn dư ${formatVND(remaining)}, mức ưu tiên: ${PRIORITY_LABELS[src.priority]}. Chuyển ${formatVND(transfer)} sang ${target.label}${partial}.`,
              };
            });
      return { exceededCategory: category, excess, suggestions, noSource: excess > 0 && suggestions.length === 0, lastAppliedAt: null };
    },
    async apply(from, to, amount) {
      const f = find(from);
      const t = find(to);
      if (!f || !t || f.limit === null || t.limit === null) throw new Error('Danh mục không hợp lệ');
      if ((f.remaining ?? 0) < amount) throw new Error(`${f.label} không còn đủ ${formatVND(amount)}`);
      f.limit -= amount;
      t.limit += amount;
      t.hasAlert = false;
      view();
    },
    async dismiss(category) {
      const c = find(category);
      if (c) c.hasAlert = false;
    },
    async reset() {
      cats = structuredClone(SNAPSHOT[account].categories);
      alerted.clear();
    },
    async chat() {
      return {
        reply: 'Trợ lý cần kết nối máy chủ để trả lời theo số liệu của bạn. Máy chủ đang khởi động, thử lại sau ít phút nhé.',
        turn_count: 0,
        max_turns: 20,
        intent: 'out_of_scope',
        recommendation_cards: null,
      };
    },
    async streak() {
      return { count: DEMO_STREAK[account], celebrateFrom: null, justEarned: null };
    },
  };
}
