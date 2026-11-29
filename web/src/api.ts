import type {
  BudgetResponse,
  BudgetUpsertRequest,
  CategoryKey,
  ChatResponse,
  CreateTransactionRequest,
  CreateTransactionResponse,
  DashboardResponse,
  ImportTransactionsResponse,
  ChangePasswordRequest,
  LoginRequest,
  MeResponse,
  LoginResponse,
  ReallocationSuggestResponse,
  RegisterRequest,
  SeedDemoResponse,
  StreakHistoryResponse,
  StreakResponse,
  SuggestionsResponse,
  TransactionsResponse,
  UpdateTransactionRequest,
} from '@app/shared';
import { getSession, saveSession } from './session';

export type TransactionExtra = Pick<CreateTransactionRequest, 'merchant' | 'date' | 'description'>;

/** Prod: VITE_API_URL=https://<api>.onrender.com ; dev: rỗng → proxy /api của Vite. */
const BASE = import.meta.env.VITE_API_URL ?? '';

/** Lỗi 4xx có mã HTTP và lỗi theo từng ô (400) để form hiện đúng chỗ. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** App đăng ký để xử lý 401 (xoá phiên, về /auth). /demo không đăng ký nên giữ hành vi cũ. */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

/** Lỗi mạng / timeout / 5xx: demo chuyển sang dữ liệu dựng sẵn. Lỗi 4xx thì không. */
export class NetworkError extends Error {}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 12_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const token = getSession()?.token;
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new NetworkError('Không kết nối được máy chủ');
  } finally {
    clearTimeout(timer);
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) onUnauthorized?.();
  if (res.status >= 500) throw new NetworkError(body?.error?.message ?? `Lỗi máy chủ ${res.status}`);
  if (!res.ok) throw new ApiRequestError(body?.error?.message ?? `Lỗi ${res.status}`, res.status, body?.error?.fields);
  return body as T;
}

/** persist = false: phiên riêng của tab (/demo); true: đăng nhập trong app (/auth). */
function keep(r: LoginResponse, persist: boolean) {
  saveSession(r.token, r.user, persist);
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

export const api = {
  async demoLogin(account: 'demo1' | 'demo2', persist = false) {
    const r = await call<LoginResponse>('/auth/demo-login', post({ account }));
    keep(r, persist);
    return r;
  },
  /** Bản sao riêng của seed cho mỗi phiên, để người sau vẫn chạy lại được cảnh A. */
  async demoClone(account: 'demo1' | 'demo2', persist = false) {
    const r = await call<LoginResponse>('/demo/clone', post({ account }), 20_000);
    keep(r, persist);
    return r;
  },
  /** FLOW 1.2–1.3: phiên lưu localStorage (7 ngày). */
  async register(body: RegisterRequest) {
    const r = await call<LoginResponse>('/auth/register', post(body));
    keep(r, true);
    return r;
  },
  async login(body: LoginRequest) {
    const r = await call<LoginResponse>('/auth/login', post(body), 20_000);
    keep(r, true);
    return r;
  },
  isLoggedIn: () => getSession() !== null,
  dashboard: (month?: string) => call<DashboardResponse>(`/dashboard${month ? `?month=${month}` : ''}`),
  budget: (month?: string) => call<BudgetResponse>(`/budget${month ? `?month=${month}` : ''}`),
  saveBudget: (req: BudgetUpsertRequest) => call<BudgetResponse>('/budget', post(req)),
  suggestions: (category: CategoryKey, budget: number) =>
    call<SuggestionsResponse>(`/suggestions?category=${encodeURIComponent(category)}&budget=${budget}`),
  streak: () => call<StreakResponse>('/streak'),
  streakHistory: (days = 30) => call<StreakHistoryResponse>(`/streak/history?days=${days}`),
  setStreakGoal: (daily_goal: number | null) =>
    call<StreakResponse>('/streak/goal', { method: 'PATCH', body: JSON.stringify({ daily_goal }) }),
  seedDemo: () => call<SeedDemoResponse>('/transactions/seed-demo', { method: 'POST' }),
  /** extra: tên nơi, ngày (từ đầu tháng này tới hôm nay), ghi chú (FLOW 2.2). */
  addTransaction: (amount: number, category: CategoryKey, extra: TransactionExtra = {}) =>
    call<CreateTransactionResponse>('/transactions', post({ amount, category, ...extra } satisfies CreateTransactionRequest)),
  me: () => call<MeResponse>('/me'),
  updateMe: (name: string) => call<MeResponse>('/me', { method: 'PATCH', body: JSON.stringify({ name }) }),
  changePassword: (body: ChangePasswordRequest) => call<void>('/me/password', post(body)),
  /** Xoá tài khoản và toàn bộ dữ liệu; cần mật khẩu hiện tại. */
  deleteMe: (password: string) => call<void>('/me', { method: 'DELETE', body: JSON.stringify({ password }) }),
  /** Lịch sử giao dịch của một tháng (mới nhất trước). */
  transactions: (month?: string) => call<TransactionsResponse>(`/transactions${month ? `?month=${month}` : ''}`),
  /** Chỉ khoản của tháng này; merchant/description = '' để xoá. Trả kèm cảnh báo như khi thêm. */
  updateTransaction: (id: string, body: UpdateTransactionRequest) =>
    call<CreateTransactionResponse>(`/transactions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTransaction: (id: string) => call<void>(`/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** FLOW 1.4 bước 3A: gửi nguyên nội dung file, server đọc lại bằng cùng hàm với bản xem trước. */
  importTransactions: (csv: string) =>
    call<ImportTransactionsResponse>('/transactions/import', { method: 'POST', body: csv, headers: { 'content-type': 'text/csv' } }, 30_000),
  suggest: (exceeded_category: CategoryKey) =>
    call<ReallocationSuggestResponse>('/reallocation/suggest', post({ exceeded_category })),
  apply: (from_category: CategoryKey, to_category: CategoryKey, transfer_amount: number) =>
    call<{ ok: true }>('/reallocation/apply', post({ from_category, to_category, transfer_amount })),
  dismiss: (category: CategoryKey) => call<{ ok: true }>('/reallocation/dismiss', post({ category })),
  reset: () => call<{ ok: true }>('/demo/reset', { method: 'POST' }),
  chat: (message: string, session_id: string) =>
    call<ChatResponse>('/chat', post({ message, session_id }), 20_000),
};
