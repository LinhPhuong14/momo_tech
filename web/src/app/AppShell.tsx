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
import { DeviceStage } from '../components/DeviceStage';
import { MilestoneBurst } from '../components/StreakArt';
import { AddSheet } from '../components/Sheets';
import { ToastStack, useToasts, type ToastFn } from '../components/Toasts';
import { Tour, tourPending, type TourStep } from '../components/Tour';
import { BudgetSetup } from '../pages/BudgetSetup';
import { ChatPage } from '../pages/ChatPage';
import { Dashboard } from '../pages/Dashboard';
import { Onboarding } from '../pages/Onboarding';
import { Reallocation } from '../pages/Reallocation';
import { Settings } from '../pages/Settings';
import { Account } from '../pages/Account';
import { Streak } from '../pages/Streak';
import { Suggestions } from '../pages/Suggestions';
import { Transactions } from '../pages/Transactions';
import { Wrapped } from '../pages/Wrapped';
import { Group } from '../pages/Group';
import { Simulate } from '../pages/Simulate';
import { Banks } from '../pages/Banks';
import { BudgetSheet } from '../components/BudgetSheet';
import { Reports } from '../pages/Reports';
import { BankInbox } from '../pages/BankInbox';
import { Transfer } from '../pages/Transfer';
import { Splits } from '../pages/Splits';
import { Link, navigate, useLocation } from '../router';
import { clearSession, getSession, isDemoSession, updateSessionUser, type SessionUser } from '../session';
import { AppContext, useApp, type AppState } from './AppContext';
import { viewMonthOf } from './month';
import { reallocationHref, splitDraftHref } from './links';
import { STAGE_COPY } from './stageCopy';
import { rememberCapture } from './voiceLog';
import { APP_ROUTES, HOME_ROUTE } from './routes';
import { FEATURES } from './features';

type Sheet = { kind: 'add' } | { kind: 'budget' } | null;

/** Khung chung của mọi màn sau đăng nhập: dữ liệu dashboard, toast, sheet thêm chi / tái phân bổ, thanh điều hướng. */
export function AppShell({ path }: { path: string }) {
  const route = APP_ROUTES[path]!;
  const { query } = useLocation();
  const [user, setUser] = useState(() => getSession()?.user ?? null);
  const [dash, setDash] = useState<DashboardResponse | null>(null);
  const [streak, setStreak] = useState<StreakResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [burst, setBurst] = useState<number | null>(null);
  const clearBurst = useCallback(() => setBurst(null), []);
  const [tour, setTour] = useState(tourPending);
  // AppShell sống qua các màn: onboarding đặt cờ rồi chuyển sang Tổng quan → đọc lại cờ mỗi lần đổi màn.
  useEffect(() => {
    if (tourPending()) setTour(true);
  }, [path]);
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
        if (top) setBurst(top.days); // US-05 AC: mốc theo thang cá nhân hóa, chúc mừng bằng huy hiệu thay cho toast
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Tài khoản demo: dữ liệu chạy tiếp theo ngày thật. Mở app là bù các ngày đã qua (server tự bỏ qua khi đã đồng bộ).
  useEffect(() => {
    api
      .timelineSync()
      .then((r) => {
        if (r.added > 0 && r.from && r.through) {
          const days = Math.round((Date.parse(r.through) - Date.parse(r.from)) / 86_400_000) + 1;
          toast(`Ví đã cập nhật ${r.added} khoản chi mô phỏng cho ${days} ngày qua, theo nhịp chi của bạn.`, 'ok');
          void refresh();
        }
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lối tắt "Thêm khoản chi" của app cài trên màn hình chính (manifest): /dashboard?add=1 mở thẳng sheet thêm chi.
  useEffect(() => {
    if (path === '/dashboard' && query.get('add') === '1' && dash) {
      setSheet({ kind: 'add' });
      navigate('/dashboard', { replace: true });
    }
  }, [path, query, dash]);

  // Phụ lục B: mất mạng → dải báo cố định; có mạng lại → tải lại số liệu.
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => {
      setOnline(true);
      void refresh();
    };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [refresh]);

  // Token hết hạn hoặc bị từ chối giữa chừng → xoá phiên, quay lại đúng màn sau khi đăng nhập lại.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
      const here = window.location.pathname + window.location.search;
      navigate(`/auth?redirect=${encodeURIComponent(here)}&expired=1`, { replace: true });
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
    // Tài khoản demo: đăng xuất là quay lại màn chọn tài khoản demo
    const demo = isDemoSession();
    clearSession();
    navigate(demo ? '/demo' : '/auth', { replace: true });
  }, []);

  const mood = useMemo(
    () => (dash ? moodOf({ categories: dash.categories, totalLimit: dash.totalLimit, totalSpent: dash.totalSpent, streakDays: streak?.streak_count ?? null, celebrateFrom: streak?.milestones[0] ?? null, period: dash.period ?? null }) : null),
    [dash, streak],
  );

  const viewingNow = !dash || viewMonthOf(query.get('month'), dash.month) === dash.month;
  const updateUser = useCallback((u: SessionUser) => {
    setUser(u);
    updateSessionUser(u);
  }, []);

  const state: AppState = { user, updateUser, dash, error, mood, streak, updateStreak: setStreak, refresh, toast, flash, openAdd: () => setSheet({ kind: 'add' }), openBudget: () => setSheet({ kind: 'budget' }), logout };

  return (
    <AppContext.Provider value={state}>
      <DeviceStage copy={STAGE_COPY[path] ?? STAGE_COPY[HOME_ROUTE]!} frameClassName="flex flex-col">
          {!online && (
            <p role="status" className="flex items-center justify-center gap-2 bg-heading px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-[13px] font-semibold text-white">
              <Icon name="wifi" size={16} className="text-gold" /> Mất kết nối mạng. Kiểm tra Wi-Fi và thử lại.
            </p>
          )}
          <div key={path} className="page-in relative min-h-0 flex-1">
            <Page path={path} />
          </div>
          {route.chrome === 'tabs' && (
            <TabBar
              path={path}
              onAdd={() => setSheet({ kind: 'add' })}
              // FLOW 2.3: đang xem tháng đã qua trên Tổng quan thì không thêm giao dịch
              addDisabled={path === '/dashboard' && !viewingNow}
            />
          )}

          {tour && path === '/dashboard' && dash && viewingNow && !sheet && <Tour steps={DASHBOARD_TOUR} onClose={() => setTour(false)} />}

          {/* Chỗ gắn cho bảng trượt mở từ trong trang (thông báo): phủ cả khung máy thay vì kẹt trong khối cha */}
          <div id="sheet-root" className="contents" />
          <ToastStack toasts={toasts} onDismiss={clear} />
          {burst !== null && <MilestoneBurst days={burst} onDone={clearBurst} />}

          {sheet?.kind === 'budget' && (
            <BudgetSheet
              onClose={() => setSheet(null)}
              onSaved={async (label) => {
                setSheet(null);
                await refresh();
                toast(`Đã chốt ngân sách ${label}`, 'ok');
              }}
            />
          )}
          {sheet?.kind === 'add' && dash && (
            <AddSheet
              categories={dash.categories.length > 0 ? dash.categories : DEFAULT_VIEWS}
              details
              assistant
              periodStart={dash.period?.start}
              onSaveMany={async (items, source) => {
                // Lưu lần lượt từng khoản người dùng đã xác nhận; khoản nào làm vượt thì mở màn tái phân bổ sau cùng.
                let over: (typeof items)[number]['category'] | null = null;
                let near: string | null = null;
                const ids: string[] = [];
                for (const it of items) {
                  const r = await api.addTransaction(it.amount, it.category, { date: it.date, description: it.description || undefined, merchant: it.merchant ?? undefined });
                  ids.push(r.transaction.id);
                  if (r.alert?.level === 'over') over = it.category;
                  else if (r.alert) near = r.alert.message;
                }
                rememberCapture(ids, source);
                await refresh();
                if (over) return navigate(reallocationHref(over));
                setSheet(null);
                // Ghi bằng lời / ảnh: mở Lịch sử với thẻ xác nhận các khoản vừa ghi (có hoàn tác).
                navigate(`/transactions?new=${ids.join(',')}&src=${source}`);
                if (near) toast(near, 'warn');
              }}
              onClose={() => setSheet(null)}
              onSubmit={async (amount, category, extra) => {
                const r = await api.addTransaction(amount, category, extra);
                await refresh();
                // Vượt → mở thẳng màn tái phân bổ (US-03 rule 2); chạm 90% → toast có nút "Xem gợi ý" (FLOW 3.1)
                if (r.alert?.level === 'over') return navigate(reallocationHref(category));
                setSheet(null);
                if (r.alert) toast(r.alert.message, 'warn', { label: 'Xem gợi ý', onClick: () => navigate(reallocationHref(category)) });
                else toast(`Đã thêm ${formatVND(amount)}`, 'ok');
              }}
            />
          )}
      </DeviceStage>
    </AppContext.Provider>
  );
}

function Page({ path }: { path: string }): ReactNode {
  const { mood, refresh } = useApp();
  switch (path) {
    case '/dashboard':
      return <Dashboard />;
    case '/chat':
      return (
        <ChatPage
          embedded
          mood={mood?.mood ?? 'calm'}
          onBudgetChanged={() => void refresh()}
          onSuggest={(c) => navigate(reallocationHref(c))}
          onOpenSplit={(d) => navigate(splitDraftHref(d))}
        />
      );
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
    case '/transactions':
      return <Transactions />;
    case '/wrapped':
      return <Wrapped />;
    case '/group':
      // Chuỗi chung đang ẩn (FEATURES): link cũ mở Streak
      return FEATURES.groupStreak ? <Group /> : <Streak />;
    case '/settings':
      return <Settings />;
    case '/settings/account':
      return <Account />;
    case '/simulate':
      return <Simulate />;
    case '/reports':
      return <Reports />;
    case '/bank-inbox':
      return <BankInbox />;
    case '/banks':
      return <Banks />;
    case '/transfer':
      return <Transfer />;
    case '/splits':
      return <Splits />;
    default:
      return <Dashboard />; // mọi route trong APP_ROUTES đều có màn; nhánh này không chạy tới
  }
}

/** 4 tooltip của Tổng quan lần đầu (FLOW 1.4). Hằng số ở module để Tour không chọn lại bước mỗi lần render. */
const DASHBOARD_TOUR: TourStep[] = [
  { target: 'vi', title: 'Ví báo tình hình bằng nét mặt', text: 'Thảnh thơi khi mọi mục còn xanh, lo lắng khi một mục chạm 90%, hoảng khi vượt. Câu bên cạnh nói rõ chuyện gì đang xảy ra.' },
  { target: 'summary', title: 'Còn chi được tháng này', text: 'Tổng ngân sách trừ số đã chi. Bấm ← để xem lại tháng trước.' },
  { target: 'category', title: 'Từng mục chi', text: 'Thanh màu theo mức chi: xanh, vàng, cam, đỏ. “Khám phá” mở gợi ý vừa số tiền còn lại, “Xem gợi ý” giúp gỡ phần vượt.' },
  { target: 'add', title: 'Thêm khoản chi', text: 'Ghi mỗi khoản chi ở đây. Dùng tới 90% hay vượt ngân sách của mục, Ví báo ngay và gợi ý lấy bớt từ mục khác.' },
];

/** Chưa đặt ngân sách nào: sheet thêm chi vẫn cho chọn 6 mục chi mặc định. */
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

/** Theo hành trình 6 bước (UAT 30/11): Tình trạng → Mô phỏng → Thử thách tuần (gồm mua sắm vừa túi; báo cáo từng ngày ở /reports) → Trợ lý. */
const TABS = [
  { href: '/dashboard', icon: 'home', label: 'Tổng quan' },
  // Linh 02/12: tab Ngân hàng (giao dịch ngoài MoMo, bản thử) thay Mô phỏng; Mô phỏng mở từ hàng Tiện ích và Hành trình
  { href: '/bank-inbox', icon: 'bank', label: 'Ngân hàng' },
  { href: '/streak', icon: 'flame', label: 'Thử thách' },
  { href: '/chat', icon: 'chat', label: 'Trợ lý' },
] as const;

/**
 * Dock điều hướng nổi (DESIGN.md · App bottom nav): viên thuốc trắng lơ lửng trên nền pastel. Mọi tab đều có biểu tượng
 * và nhãn nhỏ bên dưới để người mới biết từng nút là gì (QC bắt bẻ 01/12, NT-004); tab đang mở có nền hồng.
 * Nút thêm chi tiêu là vòng tròn magenta ở giữa. Cài đặt (/settings) mở từ nút bánh răng trên Tổng quan.
 */
function TabBar({ path, onAdd, addDisabled }: { path: string; onAdd: () => void; addDisabled: boolean }) {
  const tab = (t: (typeof TABS)[number]) => {
    const on = path === t.href;
    return (
      <Link
        key={t.href}
        href={t.href}
        aria-current={on ? 'page' : undefined}
        // Kích thước theo px: chữ phóng to (cỡ chữ hệ thống 200%) không làm thanh dưới tràn và cắt mất nút (QC 01/12 S4)
        className={`press dock-tab flex h-[52px] w-[64px] shrink-0 flex-col items-center justify-center gap-[3px] rounded-[20px] text-[12px] font-semibold leading-none transition-colors duration-200 ${
          on ? 'dock-on text-primary' : 'text-heading/70 hover:text-primary'
        }`}
      >
        <Icon name={t.icon} size={20} />
        <span className="max-w-full truncate whitespace-nowrap">{t.label}</span>
      </Link>
    );
  };
  return (
    <div className="relative z-10 flex justify-center px-[12px] pb-[max(12px,env(safe-area-inset-bottom))] pt-[6px]">
      <nav aria-label="Điều hướng app" className="dock flex max-w-full items-center gap-[2px] rounded-[26px] p-[6px]">
        {tab(TABS[0])}
        {tab(TABS[1])}
        <button
          data-tour="add"
          onClick={onAdd}
          disabled={addDisabled}
          aria-label={addDisabled ? 'Thêm chi tiêu (chỉ thêm được cho tháng này)' : 'Thêm chi tiêu'}
          title={addDisabled ? 'Chỉ thêm được cho tháng này' : 'Thêm chi tiêu'}
          className="press mx-[2px] grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent to-primary text-white shadow-cta hover:brightness-110 disabled:from-body/40 disabled:to-body/40 disabled:shadow-none"
        >
          <Icon name="plus" size={24} duo={false} />
        </button>
        {tab(TABS[2])}
        {tab(TABS[3])}
      </nav>
    </div>
  );
}
