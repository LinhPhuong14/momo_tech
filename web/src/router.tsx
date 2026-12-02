import { useEffect, useRef, useSyncExternalStore, type AnchorHTMLAttributes } from 'react';

/**
 * Router của app (T10): đường dẫn + query string theo History API, không dùng thư viện.
 * Bảng route nằm ở `src/app/routes.ts`; `src/main.tsx` chọn màn theo bảng đó.
 */

function subscribe(on: () => void) {
  window.addEventListener('popstate', on);
  return () => window.removeEventListener('popstate', on);
}
const snapshot = () => window.location.pathname + window.location.search;

export interface Location {
  /** '/dashboard', đã bỏ dấu '/' thừa ở cuối. */
  path: string;
  /** Query string, ví dụ '?category=food'. Rỗng nếu không có. */
  search: string;
  query: URLSearchParams;
}

export function useLocation(): Location {
  const full = useSyncExternalStore(subscribe, snapshot);
  const i = full.indexOf('?');
  const rawPath = i < 0 ? full : full.slice(0, i);
  const search = i < 0 ? '' : full.slice(i);
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
  return { path, search, query: new URLSearchParams(search) };
}

/** Giữ cho code cũ (landing, demo). */
export function usePath(): string {
  return useLocation().path;
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (to === snapshot()) return;
  // Ghi màn vừa rời vào bước mới để nút quay lại về đúng nơi người dùng đến (goBack)
  if (opts.replace) window.history.replaceState({ from: (window.history.state as { from?: string } | null)?.from }, '', to);
  else window.history.pushState({ from: snapshot() }, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
  if (!opts.replace) window.scrollTo(0, 0);
}

/**
 * Nút quay lại ở đầu màn: về màn trước trong app nếu người dùng đi từ đó tới (giống nút Back của điện thoại), mở thẳng
 * bằng đường dẫn thì về `fallback`. Trước đây màn Liên kết ngân hàng luôn về Cài đặt, kể cả khi đi từ tab Ngân hàng.
 */
export function goBack(fallback: string) {
  const from = (window.history.state as { from?: string } | null)?.from;
  if (from && from.startsWith('/') && from !== snapshot()) window.history.back();
  else navigate(fallback, { replace: true });
}

/** Chuyển trang ngay khi render (dùng cho guard đăng nhập). */
export function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
}

/** Chỉ nhận đường dẫn nội bộ ('/x'), chặn '//evil.com' và URL tuyệt đối trong ?redirect=. */
export function safeRedirect(target: string | null, fallback: string): string {
  return target && target.startsWith('/') && !target.startsWith('//') ? target : fallback;
}

export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || !href.startsWith('/')) return;
        e.preventDefault();
        navigate(href);
      }}
      {...rest}
    />
  );
}

let layerSeq = 0;
/**
 * Hộp/sheet đang mở chiếm một bước lịch sử (cùng URL): nút Back của điện thoại đóng hộp trước, không rời màn
 * (QC bắt bẻ 01/12, NT-001). Đóng bằng nút trong hộp thì gỡ bước đó; nếu đã chuyển sang màn khác thì để nguyên.
 */
export function useBackToClose(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const id = ++layerSeq;
    const prev = (window.history.state ?? {}) as Record<string, unknown>;
    window.history.pushState({ ...prev, layer: id }, '');
    let popped = false;
    const on = () => {
      if ((window.history.state as { layer?: number } | null)?.layer === id) return;
      popped = true;
      close.current();
    };
    window.addEventListener('popstate', on);
    return () => {
      window.removeEventListener('popstate', on);
      if (popped) return;
      // Chờ hết lượt hiện tại: nếu code vừa navigate() sang màn khác thì bước của hộp không còn ở đỉnh, bỏ qua.
      setTimeout(() => {
        if ((window.history.state as { layer?: number } | null)?.layer === id) window.history.back();
      }, 0);
    };
  }, []);
}
