/**
 * Phiên đăng nhập phía web.
 * - Đăng nhập trong app (/auth): localStorage, sống theo hạn JWT (7 ngày), đúng FLOW 1.
 * - Bản sao demo của /demo: sessionStorage, mỗi tab một tài khoản riêng (Change Boundaries #7).
 * Tab nào có sessionStorage thì dùng nó trước.
 * - Phiên demo còn được chép một bản ở localStorage (DEMO_COPY). Tab mới mở thẳng một màn trong app (vd /dashboard)
 *   mà chưa có phiên thì nhận bản này (adoptDemoSession), khỏi phải đăng nhập lại (QC 20 kịch bản, S13). /demo vẫn
 *   tạo bản sao riêng cho từng tab; /auth và trang giới thiệu không tự nhận bản này.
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
const DEMO_COPY = 'demo_session';
/** Phiên đang dùng là tài khoản demo (bản sao dữ liệu mẫu): Tổng quan hiện chip "Bản thử" để đổi tài khoản. */
const DEMO_FLAG = 'demo';
/** Lần đọc gần nhất vừa bỏ một token đã hết hạn: trang đăng nhập nói rõ "phiên đã hết hạn". */
let dropped = false;
export const sessionJustExpired = () => dropped;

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
    if (exp !== null) dropped = true;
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
export function saveSession(token: string, user: SessionUser | null, persist: boolean, demo = false) {
  const store = persist ? localStorage : sessionStorage;
  if (persist) {
    sessionStorage.removeItem(TOKEN);
    sessionStorage.removeItem(USER);
    sessionStorage.removeItem(DEMO_FLAG);
  }
  store.setItem(TOKEN, token);
  if (demo) store.setItem(DEMO_FLAG, '1');
  else store.removeItem(DEMO_FLAG);
  if (user) store.setItem(USER, JSON.stringify(user));
  else store.removeItem(USER);
  if (persist) localStorage.removeItem(DEMO_COPY);
  else localStorage.setItem(DEMO_COPY, JSON.stringify({ token, user }));
}

/**
 * Bản thử đã mở bằng /auth (nút tài khoản demo hoặc demo1@test.com) trên máy này: token theo từng mẫu, giữ cả khi đăng xuất
 * hay token hết hạn. Lần mở sau web gửi lại để máy chủ dùng tiếp đúng bản đó, không tạo bản mới từ dữ liệu mẫu (Linh 02/12).
 * Muốn bắt đầu lại thì dùng "Khôi phục dữ liệu mẫu" trong Tài khoản.
 */
const DEMO_KEEP = 'demo_keep';

function demoKeep(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(DEMO_KEEP) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Ghi nhớ token nếu đây là một bản thử (id u_demo1_xxxx / u_demo2_xxxx). */
export function rememberDemo(token: string, userId: string) {
  const m = /^u_(demo[12])_/.exec(userId);
  if (!m) return;
  localStorage.setItem(DEMO_KEEP, JSON.stringify({ ...demoKeep(), [m[1]!]: token }));
}

/** Token bản thử đã nhớ: của một mẫu, hoặc của mọi mẫu (đăng nhập bằng email chưa biết là mẫu nào). */
export function demoResume(account?: 'demo1' | 'demo2'): string[] | undefined {
  const k = demoKeep();
  const xs = (account ? [k[account]] : [k.demo1, k.demo2]).filter((t): t is string => typeof t === 'string' && t.length > 0);
  return xs.length > 0 ? xs : undefined;
}

/** Tab chưa có phiên: nhận bản sao phiên demo gần nhất (còn hạn) vào phiên của tab này. */
export function adoptDemoSession(): boolean {
  type Copy = { token?: string; user?: SessionUser | null };
  let copy: Copy | null;
  try {
    copy = JSON.parse(localStorage.getItem(DEMO_COPY) ?? 'null') as Copy | null;
  } catch {
    copy = null;
  }
  const exp = copy?.token ? expOf(copy.token) : null;
  if (!copy?.token || exp === null || exp * 1000 <= Date.now()) {
    localStorage.removeItem(DEMO_COPY);
    return false;
  }
  sessionStorage.setItem(TOKEN, copy.token);
  sessionStorage.setItem(DEMO_FLAG, '1');
  if (copy.user) sessionStorage.setItem(USER, JSON.stringify(copy.user));
  return true;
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
    s.removeItem(DEMO_FLAG);
  }
  localStorage.removeItem(DEMO_COPY);
  // Số tài khoản đủ mà màn Chuyển tiền nhớ trên máy này: đăng xuất là xoá, người sau không thấy
  localStorage.removeItem('vi.transfer.accounts');
}

/** Phiên của tab này (hoặc phiên lưu lâu) là tài khoản demo. */
export function isDemoSession(): boolean {
  const store = sessionStorage.getItem(TOKEN) ? sessionStorage : localStorage;
  return store.getItem(DEMO_FLAG) === '1';
}
