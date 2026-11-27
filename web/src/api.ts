import type { ChatResponse, LoginResponse } from '@app/shared';

/** Prod: VITE_API_URL=https://<api>.onrender.com ; dev: rỗng → proxy /api của Vite. */
const BASE = import.meta.env.VITE_API_URL ?? '';

let token: string | null = sessionStorage.getItem('token');

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message ?? `Lỗi ${res.status}`);
  return body as T;
}

export const api = {
  async demoLogin(account: 'demo1' | 'demo2') {
    const r = await call<LoginResponse>('/auth/demo-login', { method: 'POST', body: JSON.stringify({ account }) });
    token = r.token;
    sessionStorage.setItem('token', r.token);
    return r;
  },
  isLoggedIn: () => token !== null,
  chat: (message: string, session_id: string) =>
    call<ChatResponse>('/chat', { method: 'POST', body: JSON.stringify({ message, session_id }) }),
};
