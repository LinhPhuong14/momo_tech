import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  DEFAULT_CATEGORY_KEYS,
  formatVND,
  moodOf,
  type CategoryBudgetView,
  type DashboardResponse,
  type StreakResponse,
} from '@app/shared';
import { api, setUnauthorizedHandler } from '../api';
import { Icon } from '../components/Icon';
import { AddSheet } from '../components/Sheets';
import { ToastStack, useToasts, type ToastFn } from '../components/Toasts';
import { BudgetSetup } from '../pages/BudgetSetup';
import { ChatPage } from '../pages/ChatPage';
import { Dashboard } from '../pages/Dashboard';
import { Onboarding } from '../pages/Onboarding';
import { Reallocation } from '../pages/Reallocation';
import { Streak } from '../pages/Streak';
import { Suggestions } from '../pages/Suggestions';
import { Link, navigate, useLocation } from '../router';
import { clearSession, getSession } from '../session';
import { AppContext, useApp, type AppState } from './AppContext';
import { viewMonthOf } from './month';
import { reallocationHref } from './links';
import { APP_ROUTES } from './routes';

type Sheet = { kind: 'add' } | null;

/** Khung chung của mọi màn sau đăng nhập: dữ liệu dashboard, toast, sheet thêm chi / tái phân bổ, thanh điều hướng. */
export function AppShell({ path }: { path: string }) {
  const route = APP_ROUTES[path]!;
  const { query } = useLocation();
  const [user] = useState(() => getSession()?.user ?? null);
  const [dash, setDash] = useState<DashboardResponse | null>(null);
  const [streak, setStreak] = useState<StreakResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const { toasts, toast, clear } = useToasts();
  const pending = useRef<Parameters<ToastFn> | null>(null);
  const flash = useCallback<ToastFn>((...args) => {
    pending.current = args;
  }, []);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      // Streak lỗi không chặn Tổng quan: Ví chỉ mất phần ăn mừng
      const [d, s] = await Promise.all([api.dashboard(), api.streak().catch(() => null)]);
      setDash(d);
      if (s) {
        setStreak(s);
        const top = s.badges.filter((b) => s.just_earned.includes(b.code)).sort((a, b) => b.days - a.days)[0];
        if (top) toast(`🏆 ${top.days} ngày liên tiếp!`, 'ok'); // US-05 AC: mốc 7/14/30 ngày
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Token hết hạn hoặc bị từ chối giữa chừng → xoá phiên, quay lại đúng màn sau khi đăng nhập lại.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
      const here = window.location.pathname + window.location.search;
      navigate(`/auth?redirect=${encodeURIComponent(here)}`, { replace: true });
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Đăng nhập / đăng xuất ở tab khác đổi token → tải lại, tránh hiện số của tài khoản cũ mà ghi vào tài khoản mới.
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.storageArea === localStorage && (e.key === 'token' || e.key === null)) window.location.reload();
    };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, []);

  // Đổi màn: xoá toast cũ và sheet đang mở, rồi hiện toast đã hẹn bằng flash() (nếu có).
  useEffect(() => {
    clear();
    setSheet(null);
    if (pending.current) {
      toast(...pending.current);
      pending.current = null;
    }
  }, [path, clear, toast]);

  const logout = useCallback(() => {
    clearSession();
    navigate('/auth', { replace: true });
  }, []);

  const mood = useMemo(
    () => (dash ? moodOf({ categories: dash.categories, totalLimit: dash.totalLimit, totalSpent: dash.totalSpent, streakDays: streak?.streak_count ?? null }) : null),
    [dash, streak],
  );

  const state: AppState = { user, dash, error, mood, streak, updateStreak: setStreak, refresh, toast, flash, openAdd: () => setSheet({ kind: 'add' }), logout };

  return (
    <AppContext.Provider value={state}>
      <div className="relative mx-auto flex h-[100dvh] w-full max-w-[480px] flex-col overflow-hidden bg-canvas md:border-x md:border-line">
        <div className="relative min-h-0 flex-1">
          <Page path={path} />
        </div>
        {route.chrome === 'tabs' && (
          <TabBar
            path={path}
            onAdd={() => setSheet({ kind: 'add' })}
            // FLOW 2.3: đang xem tháng đã qua trên Tổng quan thì không thêm giao dịch
            addDisabled={path === '/dashboard' && !!dash && viewMonthOf(query.get('month'), dash.month) !== dash.month}
          />
        )}

        <ToastStack toasts={toasts} onDismiss={clear} />

        {sheet?.kind === 'add' && dash && (
          <AddSheet
            categories={dash.categories.length > 0 ? dash.categories : DEFAULT_VIEWS}
            onClose={() => setSheet(null)}
            onSubmit={async (amount, category) => {
              const r = await api.addTransaction(amount, category);
              await refresh();
              // Vượt → mở thẳng màn tái phân bổ (US-03 rule 2); chạm 90% → toast có nút "Xem gợi ý" (FLOW 3.1)
              if (r.alert?.level === 'over') return navigate(reallocationHref(category));
              setSheet(null);
              if (r.alert) toast(r.alert.message, 'warn', { label: 'Xem gợi ý', onClick: () => navigate(reallocationHref(category)) });
              else toast(`Đã thêm ${formatVND(amount)}`, 'ok');
            }}
          />
        )}
      </div>
    </AppContext.Provider>
  );
}

function Page({ path }: { path: string }): ReactNode {
  const { mood } = useApp();
  switch (path) {
    case '/dashboard':
      return <Dashboard />;
    case '/chat':
      return <ChatPage embedded mood={mood?.mood ?? 'calm'} />;
    case '/budget/setup':
      return <BudgetSetup />;
    case '/onboarding':
      return <Onboarding />;
    case '/reallocation':
      return <Reallocation />;
    case '/suggestions':
      return <Suggestions />;
    case '/streak':
      return <Streak />;
    default:
      return <Dashboard />; // mọi route trong APP_ROUTES đều có màn; nhánh này không chạy tới
  }
}

/** Chưa đặt ngân sách nào: sheet thêm chi vẫn cho chọn 6 danh mục mặc định. */
const DEFAULT_VIEWS: CategoryBudgetView[] = DEFAULT_CATEGORY_KEYS.map((key) => ({
  key,
  label: CATEGORY_LABELS[key],
  icon: CATEGORY_ICONS[key],
  priority: 2,
  limit: null,
  spent: 0,
  remaining: null,
  pct: null,
  status: 'none',
  hasAlert: false,
}));

const TABS = [
  { href: '/dashboard', icon: 'home', label: 'Tổng quan' },
  { href: '/suggestions', icon: 'tag', label: 'Gợi ý' },
  { href: '/chat', icon: 'chat', label: 'Trợ lý' },
  { href: '/streak', icon: 'flame', label: 'Streak' },
] as const;

/** 4 tab + nút thêm chi nổi ở giữa (DESIGN.md · App bottom nav). Cài đặt nằm ở góc trên Tổng quan (US-02). */
function TabBar({ path, onAdd, addDisabled }: { path: string; onAdd: () => void; addDisabled: boolean }) {
  const tab = (t: (typeof TABS)[number]) => (
    <Link
      key={t.href}
      href={t.href}
      aria-current={path === t.href ? 'page' : undefined}
      className={`flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[11.5px] font-semibold ${path === t.href ? 'text-primary' : 'text-body hover:text-heading'}`}
    >
      <Icon name={t.icon} size={22} />
      {t.label}
    </Link>
  );
  return (
    <nav aria-label="Điều hướng app" className="relative flex items-end border-t border-line bg-white px-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
      {tab(TABS[0])}
      {tab(TABS[1])}
      <div className="flex flex-1 justify-center">
        <button
          onClick={onAdd}
          disabled={addDisabled}
          aria-label={addDisabled ? 'Thêm chi tiêu (chỉ thêm được cho tháng này)' : 'Thêm chi tiêu'}
          title={addDisabled ? 'Chỉ thêm được cho tháng này' : undefined}
          className="-mt-6 mb-1 grid h-14 w-14 place-items-center rounded-full bg-primary text-white shadow-cta ring-4 ring-white transition-colors hover:bg-accent disabled:bg-body/40 disabled:shadow-none"
        >
          <Icon name="plus" size={26} />
        </button>
      </div>
      {tab(TABS[2])}
      {tab(TABS[3])}
    </nav>
  );
}
