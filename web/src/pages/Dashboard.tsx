import { useEffect, useState, type CSSProperties } from 'react';
import { formatVND, isFixedCost, MOOD_LABELS, type CategoryBudgetView, type DashboardResponse, type InsightsResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { dashboardHref, MONTHS_BACK, shiftMonth, viewMonthOf } from '../app/month';
import { CategoryRow } from '../components/Budget';
import { Journey } from '../components/Journey';
import { GroupCard } from '../components/GroupCard';
import { FEATURES } from '../app/features';
import { WrappedPromo } from '../components/WrappedPromo';
import { addDay, ddmm, InsightPanel, useInsightAction, useInsights } from '../components/InsightPanel';
import { Icon } from '../components/Icon';
import { NotificationBell } from '../components/Notifications';
import { BankNotice, useBankFeed } from '../components/BankFeed';
import { Flame } from '../components/StreakArt';
import { useCountUp } from '../components/useCountUp';
import { Vi } from '../components/Vi';
import { greetingVN, monthLabel, monthSlash } from '../demo/time';
import { Link, navigate, useLocation } from '../router';
import { reallocationHref, suggestionsHref } from '../app/links';
import { isDemoSession } from '../session';
import { SUGGEST_KEYS } from './Suggestions';

/**
 * /dashboard: US-01. Đầu màn là Ví và một câu (Change Boundaries #2), số liệu nằm bên dưới.
 * ?month=YYYY-MM xem lại tháng trước (FLOW 2.3): chỉ đọc, không badge "Xem gợi ý", không thêm giao dịch.
 * Ví luôn nói về tháng này; tháng đang xem chỉ đổi phần số liệu.
 */
export function Dashboard() {
  const { user, dash, error, mood, streak, refresh, openAdd } = useApp();
  const { query } = useLocation();
  const current = dash?.month ?? '';
  const month = current ? viewMonthOf(query.get('month'), current) : '';
  const isPast = month !== current;
  const insights = useInsights();
  const act = useInsightAction();
  const bank = useBankFeed();

  // Tháng đã qua không đổi được nữa (thêm chi, tái phân bổ, sửa ngân sách đều chỉ cho tháng này) → giữ cache trong phiên.
  const [past, setPast] = useState<Record<string, DashboardResponse>>({});
  const [pastError, setPastError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!isPast || past[month]) return;
    let alive = true;
    setPastError(null);
    api.dashboard(month).then(
      (d) => alive && setPast((p) => ({ ...p, [month]: d })),
      (e: Error) => alive && setPastError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [isPast, month, past, retry]);

  if (!dash || !mood) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-8 text-center">
        <Vi mood={error ? 'worried' : 'calm'} size={112} />
        {error ? (
          <>
            <p className="mt-4 text-[17px] font-bold">Chưa tải được ngân sách</p>
            <p className="mt-1 text-[14px] text-body">{error}</p>
            <button onClick={() => void refresh()} className="press mt-6 min-h-[44px] rounded-well bg-primary px-5 text-[15px] font-bold text-white hover:bg-accent">
              Thử lại
            </button>
          </>
        ) : (
          <p className="mt-4 text-[17px] font-bold">Ví đang mở sổ…</p>
        )}
      </div>
    );
  }

  const view = isPast ? (past[month] ?? null) : dash;
  const tip = insights?.insight ?? null;
  const bubble = tip?.text ?? mood.line;
  const go = (m: string) => navigate(dashboardHref(m, current), { replace: true });
  const name = user?.name ?? 'Bạn';
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join('');

  return (
    <div className="h-full overflow-y-auto pb-6">
      <section className="wash-head relative overflow-hidden rounded-b-[34px] px-5 pb-16 pt-[max(1rem,env(safe-area-inset-top))] text-heading">
        <div className="relative flex items-center gap-2">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-accent to-primary text-[15px] font-bold text-white ring-[3px] ring-white" aria-hidden>
            {initials}
          </span>
          <div className="ml-1 min-w-0 flex-1">
            <p className="text-[12.5px] text-body">{greetingVN()}</p>
            <p className="truncate text-[17px] font-semibold tracking-[-0.01em]">{name}</p>
            {/* Tài khoản demo: một chip nhỏ thay cho cả màn demo riêng (QC bắt bẻ 01/12, NT-002) */}
            {isDemoSession() && (
              <Link href="/demo" className="-ml-1 mt-0.5 inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-full px-1 text-[12px] font-semibold text-primary hover:underline">
                <span className="rounded-full bg-white px-2 py-0.5">Bản thử</span> Đổi
              </Link>
            )}
          </div>
          {streak && streak.daily_goal !== null && (
            <Link
              href="/streak"
              aria-label={`Chuỗi ${streak.streak_count} ngày, mở Thử thách`}
              className="press num inline-flex h-11 items-center gap-1 rounded-full bg-white pl-2.5 pr-3.5 text-[15px] font-semibold text-heading shadow-[0_6px_16px_-8px_rgba(165,0,100,0.35)] hover:bg-white/90"
            >
              <Flame size={20} lit={streak.streak_count > 0} className="text-primary/50" /> {streak.streak_count} ngày
            </Link>
          )}
          <NotificationBell />
          <Link href="/settings" aria-label="Cài đặt" className="press grid h-11 w-11 place-items-center rounded-full bg-white text-heading shadow-[0_6px_16px_-8px_rgba(165,0,100,0.35)] hover:bg-white/90">
            <Icon name="gear" size={20} />
          </Link>
        </div>
        <div data-tour="vi" className="relative mt-5 flex items-end gap-3">
          <span className="vi-halo -mb-2 shrink-0">
            <Vi mood={mood.mood} size={104} labelled={false} />
          </span>
          <div className="relative mb-3 min-w-0 flex-1 rounded-[22px] rounded-bl-[8px] bg-white/90 px-4 py-3 text-heading shadow-[0_14px_30px_-18px_rgba(165,0,100,0.45)] backdrop-blur-sm">
            <p className="sr-only">Ví đang {MOOD_LABELS[mood.mood]}.</p>
            {/* Bong bóng nói đúng nhận định hôm nay (cùng nguồn với dự báo), không còn câu cảm xúc riêng lệch tông (QC UX 02/12, U2) */}
            <p key={bubble} className="say-in num text-[16px] font-semibold leading-snug" aria-live="polite">
              {bubble}
            </p>
            {tip?.action && (
              <button
                type="button"
                onClick={() => act(tip.action!)}
                className="press mt-2 inline-flex min-h-[40px] items-center gap-1 rounded-full bg-blush px-3.5 text-[14px] font-bold text-primary hover:bg-primary hover:text-white"
              >
                {tip.action.label} <Icon name="arrow-right" size={14} />
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="relative -mt-10 px-4" aria-label={`Tổng quan tháng ${monthSlash(month)}`}>
        <div data-tour="summary" className="rise-in rounded-panel bg-white p-5 shadow-panel">
          <MonthSwitch month={month} current={current} onChange={go} payday={dash.period?.payday} />
          {(dash.period?.payday ?? 1) > 1 && <CycleNote month={month} payday={dash.period!.payday} />}
          {view ? (
            <Summary view={view} isPast={isPast} onBack={() => go(current)} insights={isPast ? null : insights} />
          ) : (
            <div className="py-6 text-center" aria-busy={!pastError}>
              {pastError ? (
                <>
                  <p className="text-[15px] font-bold">Chưa tải được tháng {monthSlash(month)}</p>
                  <p className="mt-1 text-[13px] text-body">{pastError}</p>
                  <button onClick={() => setRetry((n) => n + 1)} className="press mt-3 min-h-[40px] rounded-well bg-primary px-4 text-[14px] font-bold text-white hover:bg-accent">
                    Thử lại
                  </button>
                </>
              ) : (
                <p className="text-[14px] font-semibold text-body">Ví đang mở sổ tháng {monthSlash(month)}…</p>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Thứ tự theo QC UX 02/12 (U1): thẻ tổng, dự báo, tiện ích, các mục chi, hành trình, tổng kết tháng */}
      {!isPast && <BankNotice feed={bank} />}
      {!isPast && <InsightPanel data={insights} />}
      {!isPast && <Tools />}

      {view && view.categories.length > 0 && (
        <section className="mt-5 px-4" aria-labelledby="cats-h">
          <div className="flex items-center justify-between px-1">
            <h2 id="cats-h" className="text-[17px] font-bold">
              Các mục chi
            </h2>
            {view.totalSpent > 0 && (
              <Link
                href={isPast ? `/transactions?month=${month}` : '/transactions'}
                className="-mr-2 inline-flex min-h-[40px] items-center gap-0.5 rounded-full px-2 text-[14px] font-semibold text-primary hover:bg-blush"
              >
                Xem khoản chi <Icon name="chevron-right" size={16} />
              </Link>
            )}
          </div>
          {view.totalSpent === 0 && (
            <p className="mt-2 rounded-well bg-well px-4 py-3 text-[14px] text-body">
              {isPast ? `Tháng ${monthSlash(month)} không có khoản chi nào.` : 'Chưa có khoản chi tháng này. Thêm khoản chi đầu tiên nhé!'}
            </p>
          )}
          <div className="mt-2 divide-y divide-line rounded-panel bg-white px-4 shadow-panel">
            {view.categories.map((c, i) => (
              <div key={`${view.month}-${c.key}`} data-tour={i === 0 ? 'category' : undefined} className="rise-in" style={{ '--i': i + 1 } as CSSProperties}>
                <CategoryRow c={c} index={i} {...(isPast ? {} : rowAction(c))} />
              </div>
            ))}
          </div>
        </section>
      )}

      {!isPast && <Journey />}
      {!isPast && <WrappedPromo />}
      {!isPast && FEATURES.groupStreak && <GroupCard className="mx-4 mt-5" />}
    </div>
  );
}

/**
 * Tiện ích (QC UX 02/12, U3): các tính năng chính trước đây nằm sâu trong Cài đặt. Trợ lý, Mô phỏng, Thử thách đã có ở
 * thanh dưới nên không lặp lại ở đây.
 */
function Tools() {
  const { openBudget } = useApp();
  const items: { icon: string; label: string; tone: string; href?: string; onClick?: () => void }[] = [
    { icon: 'settings', label: 'Ngân sách', tone: 'bg-blush text-primary', onClick: openBudget },
    { icon: 'receipt', label: 'Lịch sử chi', tone: 'bg-well text-heading', href: '/transactions' },
    { icon: 'tag', label: 'Gợi ý chi tiêu', tone: 'bg-goldsoft text-goldink', href: '/suggestions' },
    { icon: 'transfer', label: 'Chuyển tiền', tone: 'bg-mintsoft text-mintink', href: '/transfer' },
    { icon: 'users', label: 'Chia tiền', tone: 'bg-blush text-primary', href: '/splits' },
    { icon: 'trend', label: 'Mô phỏng', tone: 'bg-goldsoft text-goldink', href: '/simulate' },
    { icon: 'star', label: 'Tháng sau', tone: 'bg-mintsoft text-mintink', href: '/budget/setup?next=1' },
    { icon: 'upload', label: 'Nhập file', tone: 'bg-well text-heading', href: '/settings?csv=1' },
  ];
  return (
    <section className="mt-5 px-4" aria-labelledby="tools-h">
      <h2 id="tools-h" className="px-1 text-[17px] font-bold">
        Tiện ích
      </h2>
      <ul className="mt-2 grid grid-cols-4 gap-y-1 rounded-panel bg-white p-2 shadow-panel">
        {items.map((t) => {
          const body = (
            <>
              <span className={`grid h-11 w-11 place-items-center rounded-full ${t.tone}`}>
                <Icon name={t.icon} size={20} />
              </span>
              <span className="text-[12.5px] font-semibold leading-tight text-heading">{t.label}</span>
            </>
          );
          const cls = 'press flex min-h-[76px] w-full flex-col items-center justify-start gap-1.5 rounded-well px-0.5 py-2 text-center hover:bg-well';
          return (
            <li key={t.label}>
              {t.href ? (
                <Link href={t.href} className={cls}>
                  {body}
                </Link>
              ) : (
                <button type="button" onClick={t.onClick} className={cls}>
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Badge "Xem gợi ý": vượt, hoặc từ 90% (FLOW 2.1) trừ chi cố định như Hóa đơn (DESIGN.md · The Fixed Cost Rule). */
function needsHelp(c: CategoryBudgetView): boolean {
  return c.status === 'over' || (c.status === 'danger' && !isFixedCost(c.key));
}

/** Một nút trên mỗi dòng: "Xem gợi ý" khi cần gỡ, "Khám phá" khi còn dư và có gợi ý cho mục chi đó (US-04). */
function rowAction(c: CategoryBudgetView): { onAction?: () => void; actionLabel?: string } {
  if (needsHelp(c)) return { onAction: () => navigate(reallocationHref(c.key)), actionLabel: 'Xem gợi ý' };
  const left = c.remaining ?? 0;
  if (SUGGEST_KEYS.includes(c.key) && left > 0) return { onAction: () => navigate(suggestionsHref(c.key, left)), actionLabel: 'Khám phá' };
  return {};
}

/** ← Tháng 11/2026 → (spec US-01). Lùi tối đa 12 tháng, không tiến quá tháng này. */
export function MonthSwitch({ month, current, onChange, payday = 1 }: { month: string; current: string; onChange: (m: string) => void; payday?: number }) {
  const canPrev = month > shiftMonth(current, -MONTHS_BACK);
  const canNext = month < current;
  const btn = 'grid h-11 w-11 place-items-center rounded-full text-heading hover:bg-well disabled:pointer-events-none disabled:opacity-30';
  return (
    <div className="-mx-2 -mt-2 flex items-center justify-between">
      <button onClick={() => onChange(shiftMonth(month, -1))} disabled={!canPrev} aria-label="Xem tháng trước" className={btn}>
        <Icon name="chevron-left" size={20} />
      </button>
      <p className="flex items-center gap-2 text-[15px] font-bold text-heading" aria-live="polite">
        {periodLabel(month, payday)}
        {month !== current && <span className="rounded-full bg-well px-2 py-0.5 text-[12px] font-semibold text-body">Đã qua</span>}
      </p>
      <button onClick={() => onChange(shiftMonth(month, 1))} disabled={!canNext} aria-label="Xem tháng sau" className={btn}>
        <Icon name="chevron-right" size={20} />
      </button>
    </div>
  );
}

/**
 * Ngày lương khác ngày 1: nói ngay dưới tên tháng vì sao tháng ngân sách không trùng tháng lịch (QC 02/12, trước đây chỉ
 * trang Cách hoạt động giải thích). Mở ra thì nói rõ kỳ, vì sao số đã chi khác sao kê theo tháng lịch, và chỗ đổi ngày lương.
 */
function CycleNote({ month, payday }: { month: string; payday: number }) {
  const [open, setOpen] = useState(false);
  const day = payday >= 31 ? 'ngày cuối tháng' : `ngày ${payday}`;
  const span = periodLabel(month, payday).replace(/^Tháng /, '');
  return (
    <div className="-mt-1 mb-1 text-center">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="cycle-note"
        className="inline-flex min-h-[32px] items-center gap-1 text-[12.5px] font-semibold text-primary"
      >
        Tính từ ngày lương ({day}), không theo lịch
        <Icon name="chevron-down" size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <p id="cycle-note" className="num mt-1 rounded-well bg-well px-3 py-2 text-left text-[12.5px] leading-snug text-body">
          Tháng ngân sách bắt đầu từ ngày bạn nhận lương, để tiền lương và các khoản chi tiêu bằng tiền lương đó nằm cùng một kỳ: {span}. Vì vậy số đã chi ở đây
          khác sao kê ngân hàng tính từ ngày 1 tới cuối tháng.{' '}
          <Link href="/settings" className="font-semibold text-primary underline-offset-2 hover:underline">
            Đổi ngày lương trong Cài đặt
          </Link>
        </p>
      )}
    </div>
  );
}

/** payday 1: "Tháng 11/2026"; ngày lương khác: "Tháng 10/11 – 09/12" (tháng ngân sách mang khoá tháng chứa ngày đầu kỳ). */
export function periodLabel(month: string, payday = 1): string {
  if (payday <= 1) return `Tháng ${monthSlash(month)}`;
  // Ngày lương 29 đến 31: tháng ngắn hơn thì kỳ bắt đầu ngày cuối tháng (31 = "Cuối tháng"), giống API
  const [y, m] = month.split('-').map(Number) as [number, number];
  const startOf = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, Math.min(payday, new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate())));
  const start = startOf(y, m - 1);
  const next = startOf(y, m);
  const end = new Date(next.getTime() - 86_400_000);
  const f = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return `Tháng ${f(start)} – ${f(end)}`;
}

function Summary({ view, isPast, onBack, insights }: { view: DashboardResponse; isPast: boolean; onBack: () => void; insights: InsightsResponse | null }) {
  const { openBudget } = useApp();
  const noBudget = view.categories.every((c) => c.limit === null);
  const left = view.totalLimit - view.totalSpent;
  const shownLeft = useCountUp(left, `left-${view.month}`);
  const pct = view.totalLimit > 0 ? Math.min(1, view.totalSpent / view.totalLimit) : 0;

  if (noBudget) {
    return isPast ? (
      <>
        <p className="mt-2 text-[15px] font-bold">Tháng {monthSlash(view.month)} chưa đặt ngân sách</p>
        <p className="num mt-1 text-[13px] text-body">Đã chi {formatVND(view.totalSpent)}</p>
        <BackToNow onClick={onBack} />
      </>
    ) : (
      <>
        <p className="mt-2 text-[17px] font-bold">Chưa có ngân sách {monthLabel(view.month).toLowerCase()}</p>
        <p className="mt-1 text-[14px] leading-snug text-body">Đặt ngân sách cho từng mục chi để Ví báo trước khi bạn sắp chi quá tay.</p>
        <button
          onClick={openBudget}
          className="press mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
        >
          Thiết lập ngân sách <Icon name="arrow-right" size={18} />
        </button>
      </>
    );
  }

  return (
    <>
      <p className="mt-1 text-[13px] font-semibold text-body">{isPast ? (left >= 0 ? 'Còn dư cuối tháng' : 'Vượt ngân sách') : 'Còn chi được'}</p>
      <p className={`num mt-0.5 text-[32px] font-bold tracking-[-0.035em] ${left < 0 ? 'text-danger' : 'text-heading'}`}>
        <span className="sr-only">{formatVND(isPast ? Math.abs(left) : left)}</span>
        <span aria-hidden>{formatVND(isPast ? Math.abs(shownLeft) : shownLeft)}</span>
      </p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-well" aria-hidden>
        <div
          key={view.month}
          className={`bar-in h-full rounded-full transition-[width] duration-700 ease-out ${isPast ? 'bg-body/50' : 'bg-gradient-to-r from-accent to-primary'}`}
          style={{ width: `${pct * 100}%` }}
        />
      </div>
      <p className="num mt-1.5 text-[12px] text-body">
        Đã chi {formatVND(view.totalSpent)} / {formatVND(view.totalLimit)}
        {/* Ghi ngày thứ mấy của tháng ngân sách để số đã chi được đọc đúng nhịp (Linh 02/12: ngày lương 15 mà hôm nay 02/12
            thì "đã chi 78%" dễ bị hiểu là 2 ngày đầu tháng) */}
        {!isPast && view.period && view.period.dayIndex > 0 && ` · ngày ${view.period.dayIndex}/${view.period.days} của tháng ngân sách`}
      </p>
      {isPast ? (
        <BackToNow onClick={onBack} />
      ) : (
        // Mức mỗi ngày do API tính (cùng số với trợ lý); lối tắt cũ chuyển xuống hàng Tiện ích (QC UX 02/12, U1/U3)
        insights?.perDayLeft != null && (
          <div className="mt-4 flex items-baseline justify-between gap-2 border-t border-line pt-3">
            <p className="text-[13px] font-semibold text-body">
              {insights.period.daysLeft <= 1 ? 'Hôm nay còn chi được' : 'Mỗi ngày còn chi được'}
              <span className="block text-[12px] font-normal">
                {insights.period.daysLeft <= 1
                  ? `Ngày cuối tháng ngân sách, tháng mới từ ${ddmm(addDay(insights.period.end))}`
                  : `${insights.period.daysLeft} ngày nữa hết tháng, không tính hóa đơn`}
              </span>
            </p>
            <p className="num text-[22px] font-extrabold tracking-[-0.02em] text-heading">{formatVND(insights.perDayLeft)}</p>
          </div>
        )
      )}
    </>
  );
}

function BackToNow({ onClick }: { onClick: () => void }) {
  return (
    <div className="mt-4 border-t border-line pt-3">
      <p className="text-[12.5px] text-body">Tháng đã qua chỉ để xem lại, không thêm hay sửa khoản chi.</p>
      <button
        onClick={onClick}
        className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-well border border-line bg-white text-[15px] font-bold text-heading hover:border-primary/40 hover:text-primary"
      >
        Về tháng này <Icon name="arrow-right" size={16} />
      </button>
    </div>
  );
}
