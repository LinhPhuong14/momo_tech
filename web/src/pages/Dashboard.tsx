import { formatVND, MOOD_LABELS } from '@app/shared';
import { useApp } from '../app/AppContext';
import { CategoryRow, QuickAction } from '../components/Budget';
import { Icon } from '../components/Icon';
import { Vi } from '../components/Vi';
import { greetingVN, monthLabel } from '../demo/time';
import { navigate } from '../router';

/** /dashboard — US-01. Đầu màn là Ví và một câu (Change Boundaries #2), số liệu nằm bên dưới. */
export function Dashboard() {
  const { user, dash, error, mood, refresh, openAdd, openRealloc, logout } = useApp();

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

  const name = user?.name ?? 'Bạn';
  // Chưa đặt ngân sách tháng này (người mới bỏ dở onboarding, hoặc sang tháng mới)
  const noBudget = dash.categories.every((c) => c.limit === null);
  const left = dash.totalLimit - dash.totalSpent;
  const pct = dash.totalLimit > 0 ? Math.min(1, dash.totalSpent / dash.totalLimit) : 0;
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
        <div className="relative mt-5 flex items-end gap-3">
          <Vi mood={mood.mood} size={104} className="-mb-2" labelled={false} />
          <div className="relative mb-3 min-w-0 flex-1 rounded-[18px] rounded-bl-[6px] bg-white px-4 py-3 text-heading shadow-lift">
            <p className="sr-only">Ví đang {MOOD_LABELS[mood.mood]}.</p>
            <p key={mood.line} className="say-in text-[16px] font-bold leading-snug" aria-live="polite">
              {mood.line}
            </p>
          </div>
        </div>
      </section>

      <section className="relative -mt-10 px-4">
        {noBudget ? (
          <div className="rounded-panel border border-line bg-white p-4 shadow-panel">
            <p className="text-[17px] font-bold">Chưa có ngân sách {monthLabel(dash.month).toLowerCase()}</p>
            <p className="mt-1 text-[14px] leading-snug text-body">Đặt hạn mức cho từng danh mục để Ví báo trước khi bạn sắp chi quá tay.</p>
            <button
              onClick={() => navigate('/budget/setup')}
              className="mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
            >
              Thiết lập ngân sách <Icon name="arrow-right" size={18} />
            </button>
          </div>
        ) : (
          <div className="rounded-panel border border-line bg-white p-4 shadow-panel">
            <p className="text-[13px] font-semibold text-body">{monthLabel(dash.month)} · còn chi được</p>
            <p className={`num mt-1 text-[26px] font-extrabold tracking-[-0.02em] ${left < 0 ? 'text-danger' : 'text-heading'}`}>{formatVND(left)}</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-well" aria-hidden>
              <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct * 100}%` }} />
            </div>
            <p className="num mt-1.5 text-[12px] text-body">
              Đã chi {formatVND(dash.totalSpent)} / {formatVND(dash.totalLimit)}
            </p>
            <div className="mt-4 grid grid-cols-4 gap-1 border-t border-line pt-3">
              <QuickAction icon="plus" label="Thêm chi tiêu" onClick={openAdd} strong />
              <QuickAction icon="chat" label="Hỏi trợ lý" onClick={() => navigate('/chat')} />
              <QuickAction icon="tag" label="Gợi ý chi tiêu" onClick={() => navigate('/suggestions')} />
              <QuickAction icon="settings" label="Ngân sách" onClick={() => navigate('/budget/setup')} />
            </div>
          </div>
        )}
      </section>

      {dash.categories.length > 0 && (
        <section className="mt-5 px-4" aria-labelledby="cats-h">
          <h2 id="cats-h" className="px-1 text-[17px] font-bold">
            Danh mục
          </h2>
          {dash.totalSpent === 0 && !noBudget && (
            <p className="mt-2 rounded-well bg-well px-4 py-3 text-[14px] text-body">Chưa có giao dịch tháng này. Thêm giao dịch đầu tiên!</p>
          )}
          <div className="mt-2 divide-y divide-line rounded-panel border border-line bg-white px-4 shadow-panel">
            {dash.categories.map((c) => (
              <CategoryRow key={c.key} c={c} onAction={c.status === 'over' ? () => void openRealloc(c.key) : undefined} actionLabel="Xem gợi ý" />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
