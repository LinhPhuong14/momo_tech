/**
 * Phiên đăng nhập phía web.
 * - Đăng nhập trong app (/auth): localStorage, sống theo hạn JWT (7 ngày), đúng FLOW 1.
 * - Bản sao demo của /demo: sessionStorage, mỗi tab một tài khoản riêng (Change Boundaries #7).
 * Tab nào có sessionStorage thì dùng nó trước.
 */
export interface SessionUser {
  id: string;
  name: string;
  email?: string;
}
export interface Session {
  token: string;
  user: SessionUser | null;
}

const TOKEN = 'token';
const USER = 'user';

/** exp (giây) trong payload JWT; null nếu không đọc được. */
function expOf(token: string): number | null {
  try {
    const b64 = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(b64)) as { exp?: number };
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

function read(store: Storage): Session | null {
  const token = store.getItem(TOKEN);
  if (!token) return null;
  const exp = expOf(token);
  if (exp === null || exp * 1000 <= Date.now()) {
    store.removeItem(TOKEN);
    store.removeItem(USER);
    return null;
  }
  let user: SessionUser | null = null;
  try {
    user = JSON.parse(store.getItem(USER) ?? 'null') as SessionUser | null;
  } catch {
    /* user hỏng thì bỏ qua, token vẫn dùng được */
  }
  return { token, user };
}

export function getSession(): Session | null {
  return read(sessionStorage) ?? read(localStorage);
}

/** persist = true: lưu localStorage và xoá phiên tab cũ để không bị nó che. */
export function saveSession(token: string, user: SessionUser | null, persist: boolean) {
  const store = persist ? localStorage : sessionStorage;
  if (persist) {
    sessionStorage.removeItem(TOKEN);
    sessionStorage.removeItem(USER);
  }
  store.setItem(TOKEN, token);
  if (user) store.setItem(USER, JSON.stringify(user));
  else store.removeItem(USER);
}

/** Đổi thông tin user trong phiên đang dùng (đổi tên), giữ nguyên token và nơi lưu. */
export function updateSessionUser(user: SessionUser) {
  const store = sessionStorage.getItem(TOKEN) ? sessionStorage : localStorage;
  store.setItem(USER, JSON.stringify(user));
}

export function clearSession() {
  for (const s of [sessionStorage, localStorage]) {
    s.removeItem(TOKEN);
    s.removeItem(USER);
  }
}
