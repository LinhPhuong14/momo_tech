import type {
  CategoryKey,
  ChatResponse,
  CreateTransactionResponse,
  DashboardResponse,
  LoginResponse,
  ReallocationSuggestResponse,
} from '@app/shared';

/** Prod: VITE_API_URL=https://<api>.onrender.com ; dev: rỗng → proxy /api của Vite. */
const BASE = import.meta.env.VITE_API_URL ?? '';

let token: string | null = sessionStorage.getItem('token');

/** Lỗi mạng / timeout / 5xx: demo chuyển sang dữ liệu dựng sẵn. Lỗi 4xx thì không. */
export class NetworkError extends Error {}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 12_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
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
  if (res.status >= 500) throw new NetworkError(body?.error?.message ?? `Lỗi máy chủ ${res.status}`);
  if (!res.ok) throw new Error(body?.error?.message ?? `Lỗi ${res.status}`);
  return body as T;
}

function setToken(t: string) {
  token = t;
  sessionStorage.setItem('token', t);
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

export const api = {
  async demoLogin(account: 'demo1' | 'demo2') {
    const r = await call<LoginResponse>('/auth/demo-login', post({ account }));
    setToken(r.token);
    return r;
  },
  /** Bản sao riêng của seed cho mỗi phiên, để người sau vẫn chạy lại được cảnh A. */
  async demoClone(account: 'demo1' | 'demo2') {
    const r = await call<LoginResponse>('/demo/clone', post({ account }), 20_000);
    setToken(r.token);
    return r;
  },
  isLoggedIn: () => token !== null,
  dashboard: () => call<DashboardResponse>('/dashboard'),
  addTransaction: (amount: number, category: CategoryKey) =>
    call<CreateTransactionResponse>('/transactions', post({ amount, category })),
  suggest: (exceeded_category: CategoryKey) =>
    call<ReallocationSuggestResponse>('/reallocation/suggest', post({ exceeded_category })),
  apply: (from_category: CategoryKey, to_category: CategoryKey, transfer_amount: number) =>
    call<{ ok: true }>('/reallocation/apply', post({ from_category, to_category, transfer_amount })),
  dismiss: (category: CategoryKey) => call<{ ok: true }>('/reallocation/dismiss', post({ category })),
  reset: () => call<{ ok: true }>('/demo/reset', { method: 'POST' }),
  chat: (message: string, session_id: string) =>
    call<ChatResponse>('/chat', post({ message, session_id }), 20_000),
};
