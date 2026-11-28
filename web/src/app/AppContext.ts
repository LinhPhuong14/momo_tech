import { createContext, useContext } from 'react';
import type { CategoryKey, DashboardResponse, MoodResult } from '@app/shared';
import type { ToastFn } from '../components/Toasts';
import type { SessionUser } from '../session';

/** Trạng thái dùng chung của các màn sau đăng nhập; `AppShell` cung cấp. */
export interface AppState {
  user: SessionUser | null;
  /** Dashboard tháng hiện tại; null khi đang tải lần đầu. */
  dash: DashboardResponse | null;
  error: string | null;
  mood: MoodResult | null;
  refresh: () => Promise<void>;
  toast: ToastFn;
  /** Toast cho màn kế tiếp: gọi ngay trước navigate() (chuyển màn sẽ xoá toast đang hiện). */
  flash: ToastFn;
  openAdd: () => void;
  openRealloc: (category: CategoryKey) => Promise<void>;
  logout: () => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp() phải nằm trong <AppShell>');
  return ctx;
}
