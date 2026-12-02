import { createContext, useContext } from 'react';
import type { DashboardResponse, MoodResult, StreakResponse } from '@app/shared';
import type { ToastFn } from '../components/Toasts';
import type { SessionUser } from '../session';

/** Trạng thái dùng chung của các màn sau đăng nhập; `AppShell` cung cấp. */
export interface AppState {
  user: SessionUser | null;
  /** Sau khi đổi tên trong Cài đặt: cập nhật lời chào và phiên đã lưu. */
  updateUser: (u: SessionUser) => void;
  /** Dashboard tháng hiện tại; null khi đang tải lần đầu. */
  dash: DashboardResponse | null;
  error: string | null;
  mood: MoodResult | null;
  /** null khi chưa tải hoặc API streak lỗi (Ví vẫn chạy, chỉ không ăn mừng). */
  streak: StreakResponse | null;
  /** Cập nhật sau PATCH /api/streak/goal mà không phải tải lại cả dashboard. */
  updateStreak: (s: StreakResponse) => void;
  refresh: () => Promise<void>;
  toast: ToastFn;
  /** Toast cho màn kế tiếp: gọi ngay trước navigate() (chuyển màn sẽ xoá toast đang hiện). */
  flash: ToastFn;
  openAdd: () => void;
  /** Bảng sửa ngân sách tháng này (bước "Chốt ngân sách" của Hành trình). */
  openBudget: () => void;
  logout: () => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp() phải nằm trong <AppShell>');
  return ctx;
}
