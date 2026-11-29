import { useEffect, useState } from 'react';
import { formatVND, isFixedCost, MOOD_LABELS, type CategoryBudgetView, type DashboardResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { dashboardHref, MONTHS_BACK, shiftMonth, viewMonthOf } from '../app/month';
import { CategoryRow, QuickAction } from '../components/Budget';
import { Icon } from '../components/Icon';
import { Vi } from '../components/Vi';
import { greetingVN, monthLabel, monthSlash } from '../demo/time';
import { Link, navigate, useLocation } from '../router';
import { reallocationHref, suggestionsHref } from '../app/links';
import { SUGGEST_KEYS } from './Suggestions';

/**
 * /dashboard — US-01. Đầu màn là Ví và một câu (Change Boundaries #2), số liệu nằm bên dưới.
 * ?month=YYYY-MM xem lại tháng trước (FLOW 2.3): chỉ đọc, không badge "Xem gợi ý", không thêm giao dịch.
 * Ví luôn nói về tháng này; tháng đang xem chỉ đổi phần số liệu.
 */
export function Dashboard() {
  const { user, dash, error, mood, streak, refresh, openAdd, logout } = useApp();
  const { query } = useLocation();
  const current = dash?.month ?? '';
  const month = current ? viewMonthOf(query.get('month'), current) : '';
  const isPast = month !== current;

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
            <button onClick={() => void refresh()} className="mt-6 min-h-[44px] rounded-well bg-primary px-5 text-[15px] font-bold text-white hover:bg-accent">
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
      <section className="relative overflow-hidden bg-primary px-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))] text-white">
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-accent blur-3xl" />
        <div className="relative flex items-center gap-2">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-white/20 text-[15px] font-bold" aria-hidden>
            {initials}
          </span>
          <div className="ml-1 min-w-0 flex-1">
            <p className="text-[12px] text-white/80">{greetingVN()}</p>
            <p className="truncate text-[16px] font-bold">{name}</p>
          </div>
          {streak && streak.daily_goal !== null && (
            <Link
              href="/streak"
              aria-label={`Streak ${streak.streak_count} ngày`}
              className="num inline-flex h-10 items-center gap-1 rounded-full bg-white/15 pl-2.5 pr-3 text-[15px] font-bold hover:bg-white/25"
            >
              <Icon name="flame" size={18} /> {streak.streak_count}
            </Link>
          )}
          <button
            onClick={() => navigate('/budget/setup')}
            aria-label="Thiết lập ngân sách"
            className="grid h-10 w-10 place-items-center rounded-full bg-white/15 hover:bg-white/25"
          >
            <Icon name="settings" size={20} />
          </button>
          <button onClick={logout} aria-label="Đăng xuất" className="grid h-10 w-10 place-items-center rounded-full bg-white/15 hover:bg-white/25">
            <Icon name="logout" size={20} />
          </button>
        </div>
        <div data-tour="vi" className="relative mt-5 flex items-end gap-3">
          <Vi mood={mood.mood} size={104} className="-mb-2" labelled={false} />
          <div className="relative mb-3 min-w-0 flex-1 rounded-[18px] rounded-bl-[6px] bg-white px-4 py-3 text-heading shadow-lift">
            <p className="sr-only">Ví đang {MOOD_LABELS[mood.mood]}.</p>
            <p key={mood.line} className="say-in text-[16px] font-bold leading-snug" aria-live="polite">
              {mood.line}
            </p>
          </div>
        </div>
      </section>

      <section className="relative -mt-10 px-4" aria-label={`Tổng quan tháng ${monthSlash(month)}`}>
        <div data-tour="summary" className="rounded-panel border border-line bg-white p-4 shadow-panel">
          <MonthSwitch month={month} current={current} onChange={go} />
          {view ? (
            <Summary view={view} isPast={isPast} onAdd={openAdd} onBack={() => go(current)} />
          ) : (
            <div className="py-6 text-center" aria-busy={!pastError}>
              {pastError ? (
                <>
                  <p className="text-[15px] font-bold">Chưa tải được tháng {monthSlash(month)}</p>
                  <p className="mt-1 text-[13px] text-body">{pastError}</p>
                  <button onClick={() => setRetry((n) => n + 1)} className="mt-3 min-h-[40px] rounded-well bg-primary px-4 text-[14px] font-bold text-white hover:bg-accent">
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

      {view && view.categories.length > 0 && (
        <section className="mt-5 px-4" aria-labelledby="cats-h">
          <h2 id="cats-h" className="px-1 text-[17px] font-bold">
            Danh mục
          </h2>
          {view.totalSpent === 0 && (
            <p className="mt-2 rounded-well bg-well px-4 py-3 text-[14px] text-body">
              {isPast ? `Tháng ${monthSlash(month)} không có giao dịch.` : 'Chưa có giao dịch tháng này. Thêm giao dịch đầu tiên!'}
            </p>
          )}
          <div className="mt-2 divide-y divide-line rounded-panel border border-line bg-white px-4 shadow-panel">
            {view.categories.map((c, i) => (
              <div key={c.key} data-tour={i === 0 ? 'category' : undefined}>
                <CategoryRow c={c} {...(isPast ? {} : rowAction(c))} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** Badge "Xem gợi ý": vượt, hoặc từ 90% (FLOW 2.1) trừ chi cố định như Hóa đơn (DESIGN.md · The Fixed Cost Rule). */
function needsHelp(c: CategoryBudgetView): boolean {
  return c.status === 'over' || (c.status === 'danger' && !isFixedCost(c.key));
}

/** Một nút trên mỗi dòng: "Xem gợi ý" khi cần gỡ, "Khám phá" khi còn dư và có gợi ý cho danh mục đó (US-04). */
function rowAction(c: CategoryBudgetView): { onAction?: () => void; actionLabel?: string } {
  if (needsHelp(c)) return { onAction: () => navigate(reallocationHref(c.key)), actionLabel: 'Xem gợi ý' };
  const left = c.remaining ?? 0;
  if (SUGGEST_KEYS.includes(c.key) && left > 0) return { onAction: () => navigate(suggestionsHref(c.key, left)), actionLabel: 'Khám phá' };
  return {};
}

/** ← Tháng 11/2026 → (spec US-01). Lùi tối đa 12 tháng, không tiến quá tháng này. */
function MonthSwitch({ month, current, onChange }: { month: string; current: string; onChange: (m: string) => void }) {
  const canPrev = month > shiftMonth(current, -MONTHS_BACK);
  const canNext = month < current;
  const btn = 'grid h-10 w-10 place-items-center rounded-full text-heading hover:bg-well disabled:pointer-events-none disabled:opacity-30';
  return (
    <div className="-mx-2 -mt-2 flex items-center justify-between">
      <button onClick={() => onChange(shiftMonth(month, -1))} disabled={!canPrev} aria-label="Xem tháng trước" className={btn}>
        <Icon name="chevron-left" size={20} />
      </button>
      <p className="flex items-center gap-2 text-[15px] font-bold text-heading" aria-live="polite">
        Tháng {monthSlash(month)}
        {month !== current && <span className="rounded-full bg-well px-2 py-0.5 text-[11.5px] font-semibold text-body">Đã qua</span>}
      </p>
      <button onClick={() => onChange(shiftMonth(month, 1))} disabled={!canNext} aria-label="Xem tháng sau" className={btn}>
        <Icon name="chevron-right" size={20} />
      </button>
    </div>
  );
}

function Summary({ view, isPast, onAdd, onBack }: { view: DashboardResponse; isPast: boolean; onAdd: () => void; onBack: () => void }) {
  const noBudget = view.categories.every((c) => c.limit === null);
  const left = view.totalLimit - view.totalSpent;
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
        <p className="mt-1 text-[14px] leading-snug text-body">Đặt hạn mức cho từng danh mục để Ví báo trước khi bạn sắp chi quá tay.</p>
        <button
          onClick={() => navigate('/budget/setup')}
          className="mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
        >
          Thiết lập ngân sách <Icon name="arrow-right" size={18} />
        </button>
      </>
    );
  }

  return (
    <>
      <p className="mt-1 text-[13px] font-semibold text-body">{isPast ? (left >= 0 ? 'Còn dư cuối tháng' : 'Vượt ngân sách') : 'Còn chi được'}</p>
      <p className={`num mt-0.5 text-[26px] font-extrabold tracking-[-0.02em] ${left < 0 ? 'text-danger' : 'text-heading'}`}>
        {formatVND(isPast ? Math.abs(left) : left)}
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-well" aria-hidden>
        <div className={`h-full rounded-full transition-[width] duration-500 ${isPast ? 'bg-body/50' : 'bg-primary'}`} style={{ width: `${pct * 100}%` }} />
      </div>
      <p className="num mt-1.5 text-[12px] text-body">
        Đã chi {formatVND(view.totalSpent)} / {formatVND(view.totalLimit)}
      </p>
      {isPast ? (
        <BackToNow onClick={onBack} />
      ) : (
        <div className="mt-4 grid grid-cols-4 gap-1 border-t border-line pt-3">
          <QuickAction icon="plus" label="Thêm chi tiêu" onClick={onAdd} strong />
          <QuickAction icon="chat" label="Hỏi trợ lý" onClick={() => navigate('/chat')} />
          <QuickAction icon="tag" label="Gợi ý chi tiêu" onClick={() => navigate('/suggestions')} />
          <QuickAction icon="settings" label="Ngân sách" onClick={() => navigate('/budget/setup')} />
        </div>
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
