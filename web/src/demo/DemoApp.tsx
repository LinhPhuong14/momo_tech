import { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatVND,
  moodOf,
  type CategoryBudgetView,
  type CategoryKey,
  type DashboardResponse,
  type ReallocationSuggestResponse,
} from '@app/shared';
import { Vi } from '../components/Vi';
import { Icon } from '../components/Icon';
import { APP_NAME, CategoryRow, Wordmark } from '../components/Budget';
import { ChatPage } from '../pages/ChatPage';
import { Link } from '../router';
import { connect, type DemoAccount, type DemoClient } from './client';
import { DEMO_STREAK, DEMO_USERS } from './snapshot';
import { clockVN, monthLabel } from './time';

type Tab = 'home' | 'chat';
type Sheet = { kind: 'add' } | { kind: 'realloc'; data: ReallocationSuggestResponse } | null;
interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'warn' | 'ok';
}

/** /demo — giao diện điện thoại kiểu app ngân hàng. Desktop: đặt trong khung máy; mobile: toàn màn hình. */
export function DemoApp() {
  return (
    <div className="min-h-full bg-canvas md:grid md:min-h-screen md:grid-cols-[1fr_auto_1fr] md:items-center md:gap-10 md:px-8 md:py-8">
      <aside className="hidden md:block md:justify-self-end">
        <div className="max-w-[300px]">
          <Link href="/" className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-body hover:text-primary">
            <Icon name="arrow-left" size={16} /> Về trang giới thiệu
          </Link>
          <div className="mt-6">
            <Wordmark className="text-[22px]" />
          </div>
          <h1 className="mt-4 text-[28px] font-bold leading-tight tracking-[-0.03em]">Bản demo chạy trên số liệu thật của máy chủ</h1>
          <p className="mt-3 text-[15px] leading-[1.6] text-body">Mỗi lần chọn tài khoản là một bản sao riêng, bạn bấm thoải mái mà không ảnh hưởng người khác.</p>
        </div>
      </aside>
      <div className="relative mx-auto h-[100dvh] w-full overflow-hidden bg-canvas md:h-[min(844px,calc(100dvh-64px))] md:w-[390px] md:rounded-[44px] md:border-[10px] md:border-heading md:shadow-phone">
        <Phone />
      </div>
      <aside className="hidden md:block">
        <ol className="max-w-[280px] space-y-4 text-[15px] leading-[1.5] text-body">
          <li>
            <p className="font-bold text-heading">Minh Anh</p>
            Thêm 390.000đ vào Ăn uống. Ví hoảng, rồi gợi ý chuyển tiền từ Giải trí.
          </li>
          <li>
            <p className="font-bold text-heading">Quang Huy</p>
            6 ngày liền chi đúng mục tiêu, Ví đang ăn mừng.
          </li>
          <li>
            <p className="font-bold text-heading">Trợ lý</p>
            Hỏi “Ngân sách tháng này?” hoặc “Hôm nay ăn gì với 150k?”.
          </li>
        </ol>
      </aside>
    </div>
  );
}

function Phone() {
  const [account, setAccount] = useState<DemoAccount | null>(null);
  const [client, setClient] = useState<DemoClient | null>(null);
  const [dash, setDash] = useState<DashboardResponse | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [sheet, setSheet] = useState<Sheet>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  // /demo?account=demo1 mở thẳng tài khoản (link từ landing, kịch bản chấm)
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current) return; // StrictMode chạy effect 2 lần → chỉ clone 1 lần
    deepLinked.current = true;
    const a = new URLSearchParams(window.location.search).get('account');
    if (a === 'demo1' || a === 'demo2') void start(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-1), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  const start = useCallback(async (acc: DemoAccount) => {
    setAccount(acc);
    setConnecting(true);
    setSlow(false);
    setError(null);
    const slowTimer = setTimeout(() => setSlow(true), 4000);
    try {
      const c = await connect(acc);
      setClient(c);
      setDash(await c.dashboard());
      setTab('home');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      clearTimeout(slowTimer);
      setConnecting(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (client) setDash(await client.dashboard());
  }, [client]);

  const leave = () => {
    setAccount(null);
    setClient(null);
    setDash(null);
    setSheet(null);
  };

  if (!account || (!client && !connecting && !error)) return <AccountPicker onPick={start} />;
  if (connecting || !client || !dash)
    return <Connecting slow={slow} error={error} onRetry={() => start(account)} onBack={leave} />;

  const streak = DEMO_STREAK[account];
  const mood = moodOf({ categories: dash.categories, totalLimit: dash.totalLimit, totalSpent: dash.totalSpent, streakDays: streak });

  return (
    <div className="relative flex h-full flex-col">
      {client.offline && (
        <div className="flex items-center gap-2 bg-warning/15 px-4 py-2 text-[12px] text-heading">
          <Icon name="wifi" size={14} className="text-warnink" />
          <span className="flex-1">Máy chủ chưa phản hồi, đang dùng dữ liệu dựng sẵn.</span>
          <button onClick={() => start(account)} className="font-bold text-primary">
            Kết nối lại
          </button>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div className={tab === 'home' ? 'h-full' : 'hidden'}>
          <Home
            account={account}
            dash={dash}
            mood={mood}
            streak={streak}
            onAdd={() => setSheet({ kind: 'add' })}
            onChat={() => { setToasts([]); setTab('chat'); }}
            onSuggest={async (k) => {
              try {
                setSheet({ kind: 'realloc', data: await client.suggest(k) });
              } catch (e) {
                toast((e as Error).message, 'warn');
              }
            }}
            onReset={async () => {
              try {
                await client.reset();
                await refresh();
                toast('Đã khôi phục dữ liệu ban đầu', 'ok');
              } catch (e) {
                toast((e as Error).message, 'warn');
              }
            }}
            onSwitch={leave}
          />
        </div>
        <div className={tab === 'chat' ? 'h-full' : 'hidden'}>
          <ChatPage key={account} embedded mood={mood.mood} send={(m, s) => client.chat(m, s)} />
        </div>
      </div>
      <BottomNav tab={tab} onTab={(t) => { setToasts([]); setTab(t); }} onAdd={() => setSheet({ kind: 'add' })} />

      <div className="pointer-events-none absolute inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 flex flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <p
            key={t.id}
            className={`sheet-in flex items-start gap-2 rounded-well px-4 py-3 text-[14px] font-semibold shadow-lift ${
              t.tone === 'warn' ? 'bg-heading text-white' : 'border border-line bg-white text-heading'
            }`}
          >
            {t.tone === 'ok' && <Icon name="check" size={18} className="mt-px text-success" />}
            {t.text}
          </p>
        ))}
      </div>

      {sheet?.kind === 'add' && (
        <AddSheet
          categories={dash.categories}
          onClose={() => setSheet(null)}
          onSubmit={async (amount, category) => {
            const r = await client.addTransaction(amount, category);
            await refresh();
            if (r.alert?.level === 'over') {
              setSheet({ kind: 'realloc', data: await client.suggest(category) });
            } else {
              setSheet(null);
              if (r.alert) toast(r.alert.message, 'warn');
              else toast(`Đã thêm ${formatVND(amount)}`, 'ok');
            }
          }}
        />
      )}
      {sheet?.kind === 'realloc' && (
        <ReallocSheet
          data={sheet.data}
          onClose={() => setSheet(null)}
          onApply={async (s) => {
            await client.apply(s.fromCategory, s.toCategory, s.transferAmount);
            await refresh();
            setSheet(null);
            toast(`Đã tái phân bổ ${formatVND(s.transferAmount)} từ ${s.fromLabel} sang ${s.toLabel} lúc ${clockVN()}`, 'ok');
          }}
          onDismiss={async () => {
            await client.dismiss(sheet.data.exceededCategory);
            await refresh();
            setSheet(null);
          }}
        />
      )}
    </div>
  );
}

// ───────── Màn chọn tài khoản ─────────

function AccountPicker({ onPick }: { onPick: (a: DemoAccount) => void }) {
  return (
    <div className="flex h-full flex-col overflow-y-auto px-5 pb-8 pt-[max(2rem,env(safe-area-inset-top))]">
      <Link href="/" className="inline-flex w-fit items-center gap-1.5 text-[14px] font-semibold text-body hover:text-primary md:hidden">
        <Icon name="arrow-left" size={16} /> Giới thiệu
      </Link>
      <div className="mt-6 flex flex-col items-center text-center">
        <Vi mood="calm" size={120} />
        <h2 className="mt-4 text-[26px] font-bold leading-tight tracking-[-0.03em]">Chào bạn, mình là Ví</h2>
        <p className="mt-2 max-w-[30ch] text-[15px] leading-[1.6] text-body">Chọn một tài khoản demo để xem {APP_NAME} hoạt động.</p>
      </div>
      <ul className="mt-8 space-y-3">
        {(Object.keys(DEMO_USERS) as DemoAccount[]).map((a) => {
          const u = DEMO_USERS[a];
          return (
            <li key={a}>
              <button
                onClick={() => onPick(a)}
                className="flex w-full items-center gap-4 rounded-panel border border-line bg-white p-4 text-left shadow-panel transition-[border-color,transform] duration-200 hover:-translate-y-px hover:border-primary/40"
              >
                <Vi mood={a === 'demo2' ? 'celebrate' : 'worried'} size={56} labelled={false} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] font-bold text-heading">{u.name}</span>
                  <span className="block text-[13px] font-semibold text-primary">{u.scene}</span>
                  <span className="mt-1 block text-[13px] leading-snug text-body">{u.hint}</span>
                </span>
                <Icon name="arrow-right" size={20} className="text-body" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Connecting({ slow, error, onRetry, onBack }: { slow: boolean; error: string | null; onRetry: () => void; onBack: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center">
      <Vi mood={error ? 'worried' : 'calm'} size={112} />
      {error ? (
        <>
          <p className="mt-4 text-[17px] font-bold">Chưa mở được tài khoản demo</p>
          <p className="mt-1 text-[14px] text-body">{error}</p>
          <div className="mt-6 flex gap-2">
            <button onClick={onBack} className="min-h-[44px] rounded-well border border-line bg-white px-4 text-[15px] font-bold">
              Quay lại
            </button>
            <button onClick={onRetry} className="min-h-[44px] rounded-well bg-primary px-4 text-[15px] font-bold text-white">
              Thử lại
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-4 text-[17px] font-bold">Ví đang mở sổ…</p>
          <p className="mt-1 min-h-[3em] max-w-[28ch] text-[14px] text-body">
            {slow ? 'Máy chủ đang khởi động, có thể mất tới 20 giây. Quá lâu thì Ví dùng dữ liệu dựng sẵn.' : ' '}
          </p>
        </>
      )}
    </div>
  );
}

// ───────── Trang chủ ─────────

function greeting(): string {
  const h = Number(clockVN().slice(0, 2));
  return h < 11 ? 'Chào buổi sáng' : h < 14 ? 'Chào buổi trưa' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
}

interface HomeProps {
  account: DemoAccount;
  dash: DashboardResponse;
  mood: ReturnType<typeof moodOf>;
  streak: number | null;
  onAdd: () => void;
  onChat: () => void;
  onSuggest: (k: CategoryKey) => void;
  onReset: () => void;
  onSwitch: () => void;
}

function Home({ account, dash, mood, streak, onAdd, onChat, onSuggest, onReset, onSwitch }: HomeProps) {
  const name = DEMO_USERS[account].name;
  const left = dash.totalLimit - dash.totalSpent;
  const pct = dash.totalLimit > 0 ? Math.min(1, dash.totalSpent / dash.totalLimit) : 0;
  return (
    <div className="h-full overflow-y-auto pb-6">
      {/* đầu màn: Ví nói thay cho bảng số */}
      <section className="relative overflow-hidden bg-primary px-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))] text-white">
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-accent blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-white/20 text-[15px] font-bold" aria-hidden>
            {name
              .split(' ')
              .map((w) => w[0])
              .join('')}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-white/80">{greeting()}</p>
            <p className="text-[16px] font-bold">{name}</p>
          </div>
          <button onClick={onSwitch} aria-label="Đổi tài khoản demo" className="grid h-10 w-10 place-items-center rounded-full bg-white/15 hover:bg-white/25">
            <Icon name="users" size={20} />
          </button>
        </div>
        <div className="relative mt-5 flex items-end gap-3">
          <Vi mood={mood.mood} size={104} className="-mb-2" labelled={false} />
          <div className="relative mb-3 min-w-0 flex-1 rounded-[18px] rounded-bl-[6px] bg-white px-4 py-3 text-heading shadow-lift">
            <p className="sr-only">Ví đang {({ calm: 'thảnh thơi', worried: 'lo lắng', stressed: 'hoảng', celebrate: 'ăn mừng' } as const)[mood.mood]}.</p>
            <p key={mood.line} className="say-in text-[16px] font-bold leading-snug" aria-live="polite">
              {mood.line}
            </p>
          </div>
        </div>
      </section>

      {/* tóm tắt tháng + thao tác nhanh */}
      <section className="relative -mt-10 px-4">
        <div className="rounded-panel border border-line bg-white p-4 shadow-panel">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[13px] font-semibold text-body">{monthLabel(dash.month)} · còn chi được</p>
            {streak !== null && (
              <p className="flex items-center gap-1 text-[13px] font-bold text-primary">
                <Icon name="flame" size={15} /> {streak} ngày
              </p>
            )}
          </div>
          <p className={`num mt-1 text-[26px] font-extrabold tracking-[-0.02em] ${left < 0 ? 'text-danger' : 'text-heading'}`}>{formatVND(left)}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-well" aria-hidden>
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct * 100}%` }} />
          </div>
          <p className="num mt-1.5 text-[12px] text-body">
            Đã chi {formatVND(dash.totalSpent)} / {formatVND(dash.totalLimit)}
          </p>
          <div className="mt-4 grid grid-cols-4 gap-1 border-t border-line pt-3">
            <QuickAction icon="plus" label="Thêm chi tiêu" onClick={onAdd} strong />
            <QuickAction icon="chat" label="Hỏi trợ lý" onClick={onChat} />
            <QuickAction icon="refresh" label="Khôi phục dữ liệu" onClick={onReset} />
            <QuickAction icon="users" label="Đổi tài khoản" onClick={onSwitch} />
          </div>
        </div>
      </section>

      <section className="mt-5 px-4" aria-labelledby="cats-h">
        <h2 id="cats-h" className="px-1 text-[17px] font-bold">
          Danh mục
        </h2>
        <div className="mt-2 divide-y divide-line rounded-panel border border-line bg-white px-4 shadow-panel">
          {dash.categories.map((c: CategoryBudgetView) => (
            <CategoryRow
              key={c.key}
              c={c}
              onAction={c.status === 'over' ? () => onSuggest(c.key) : undefined}
              actionLabel="Xem gợi ý"
            />
          ))}
        </div>
      </section>
    </div>
  );
}

function QuickAction({ icon, label, onClick, strong = false }: { icon: string; label: string; onClick: () => void; strong?: boolean }) {
  return (
    <button onClick={onClick} className="group flex flex-col items-center gap-1.5 rounded-well px-1 py-1.5 text-center hover:bg-well">
      <span className={`grid h-11 w-11 place-items-center rounded-[14px] ${strong ? 'bg-primary text-white' : 'bg-blush text-primary'}`}>
        <Icon name={icon} size={20} />
      </span>
      <span className="text-[11.5px] font-semibold leading-tight text-heading">{label}</span>
    </button>
  );
}

function BottomNav({ tab, onTab, onAdd }: { tab: Tab; onTab: (t: Tab) => void; onAdd: () => void }) {
  const item = (t: Tab, icon: string, label: string) => (
    <button
      onClick={() => onTab(t)}
      aria-current={tab === t ? 'page' : undefined}
      className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11.5px] font-semibold ${tab === t ? 'text-primary' : 'text-body'}`}
    >
      <Icon name={icon} size={22} />
      {label}
    </button>
  );
  return (
    <nav aria-label="Điều hướng app" className="relative flex items-end border-t border-line bg-white px-6 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
      {item('home', 'home', 'Trang chủ')}
      <div className="flex flex-1 justify-center">
        <button
          onClick={onAdd}
          aria-label="Thêm chi tiêu"
          className="-mt-6 grid h-14 w-14 place-items-center rounded-full bg-primary text-white shadow-cta ring-4 ring-white transition-colors hover:bg-accent"
        >
          <Icon name="plus" size={26} />
        </button>
      </div>
      {item('chat', 'chat', 'Trợ lý')}
    </nav>
  );
}

// ───────── Sheet thêm chi tiêu ─────────

function SheetFrame({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <button aria-label="Đóng" onClick={onClose} className="fade-in absolute inset-0 bg-heading/40" />
      <div role="dialog" aria-modal="true" aria-label={title} className="sheet-in relative max-h-[88%] overflow-y-auto rounded-t-[24px] bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden />
        <div className="mt-3 flex items-center justify-between">
          <h2 className="text-[19px] font-bold tracking-[-0.02em]">{title}</h2>
          <button onClick={onClose} aria-label="Đóng" className="grid h-9 w-9 place-items-center rounded-full hover:bg-well">
            <Icon name="x" size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const PRESETS = [50_000, 100_000, 390_000];
const digits = (s: string) => Number(s.replace(/\D/g, '').slice(0, 10)) || 0;

function AddSheet({
  categories,
  onClose,
  onSubmit,
}: {
  categories: CategoryBudgetView[];
  onClose: () => void;
  onSubmit: (amount: number, category: CategoryKey) => Promise<void>;
}) {
  const [amount, setAmount] = useState(0);
  const [category, setCategory] = useState<CategoryKey>('food');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <SheetFrame title="Thêm khoản chi" onClose={onClose}>
      <form
        className="mt-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (amount <= 0) return setErr('Nhập số tiền lớn hơn 0đ');
          setBusy(true);
          setErr(null);
          try {
            await onSubmit(amount, category);
          } catch (x) {
            setErr((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <label htmlFor="amt" className="text-[13px] font-semibold text-body">
          Số tiền
        </label>
        <div className="mt-1 flex items-baseline gap-1 border-b-2 border-line pb-1 focus-within:border-primary">
          <input
            id="amt"
            ref={inputRef}
            inputMode="numeric"
            autoComplete="off"
            value={amount ? amount.toLocaleString('vi-VN') : ''}
            onChange={(e) => setAmount(digits(e.target.value))}
            placeholder="0"
            className="num min-w-0 flex-1 bg-transparent text-[32px] font-extrabold tracking-[-0.02em] text-heading outline-none placeholder:text-line"
          />
          <span className="text-[22px] font-bold text-body">đ</span>
        </div>
        <div className="mt-3 flex gap-2">
          {PRESETS.map((p) => (
            <button
              type="button"
              key={p}
              onClick={() => setAmount(p)}
              className={`num rounded-full border px-3 py-1.5 text-[14px] font-semibold ${amount === p ? 'border-primary bg-blush text-primary' : 'border-line text-heading hover:border-primary/40'}`}
            >
              {formatVND(p)}
            </button>
          ))}
        </div>
        <fieldset className="mt-5">
          <legend className="text-[13px] font-semibold text-body">Danh mục</legend>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {categories.map((c) => (
              <label
                key={c.key}
                className={`flex cursor-pointer flex-col items-center gap-1 rounded-well border px-1 py-2.5 text-center text-[12.5px] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                  category === c.key ? 'border-primary bg-blush text-primary' : 'border-line text-heading'
                }`}
              >
                <input type="radio" name="cat" value={c.key} checked={category === c.key} onChange={() => setCategory(c.key)} className="sr-only" />
                <Icon name={c.icon} size={20} />
                <span className="leading-tight">{c.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {err && (
          <p role="alert" className="mt-3 text-[14px] font-semibold text-danger">
            {err}
          </p>
        )}
        <button
          disabled={busy}
          className="mt-5 min-h-[48px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta transition-colors hover:bg-accent disabled:opacity-60"
        >
          {busy ? 'Đang lưu…' : 'Thêm khoản chi'}
        </button>
      </form>
    </SheetFrame>
  );
}

// ───────── Sheet tái phân bổ ─────────

type Suggestion = ReallocationSuggestResponse['suggestions'][number];

function ReallocSheet({
  data,
  onClose,
  onApply,
  onDismiss,
}: {
  data: ReallocationSuggestResponse;
  onClose: () => void;
  onApply: (s: Suggestion) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const label = data.suggestions[0]?.toLabel ?? 'Danh mục';
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(null);
    }
  };

  return (
    <SheetFrame title="Gỡ phần vượt" onClose={onClose}>
      <div className="mt-3 flex items-center gap-3 rounded-well bg-danger/10 p-3">
        <Vi mood="stressed" size={52} labelled={false} />
        <p className="text-[15px] font-bold leading-snug text-heading">
          {data.excess > 0 ? (
            <>
              {label} vượt <span className="num text-danger">{formatVND(data.excess)}</span>. Chọn một nguồn để bù:
            </>
          ) : (
            'Danh mục này không còn vượt ngân sách.'
          )}
        </p>
      </div>
      {data.noSource ? (
        <div className="mt-4 rounded-well bg-well p-4">
          <p className="text-[15px] font-bold">Hầu hết ngân sách tháng này đã được phân bổ hết</p>
          <button disabled className="mt-3 min-h-[44px] w-full rounded-well border border-line bg-white text-[15px] font-bold text-body">
            Điều chỉnh tổng ngân sách tháng này (sắp có)
          </button>
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {data.suggestions.map((s, i) => (
            <li key={s.fromCategory} className={`rounded-well border p-3 ${i === 0 ? 'border-primary/40 bg-blush/40' : 'border-line'}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[15px] font-bold">
                  {s.fromLabel} → {s.toLabel}
                </p>
                <p className="num text-[15px] font-extrabold text-primary">{formatVND(s.transferAmount)}</p>
              </div>
              <p className="mt-1 text-[13px] leading-snug text-body">{s.explanation}</p>
              <button
                onClick={() => run(s.fromCategory, () => onApply(s))}
                disabled={busy !== null}
                className={`mt-3 min-h-[40px] w-full rounded-[10px] text-[14px] font-bold transition-colors disabled:opacity-60 ${
                  i === 0 ? 'bg-primary text-white hover:bg-accent' : 'bg-white text-primary ring-1 ring-primary/30 hover:bg-blush'
                }`}
              >
                {busy === s.fromCategory ? 'Đang áp dụng…' : 'Áp dụng'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {err && (
        <p role="alert" className="mt-3 text-[14px] font-semibold text-danger">
          {err}
        </p>
      )}
      {data.suggestions.length > 0 && (
        <button
          onClick={() => run('dismiss', onDismiss)}
          disabled={busy !== null}
          className="mt-3 min-h-[44px] w-full rounded-well text-[15px] font-bold text-body hover:bg-well disabled:opacity-60"
        >
          Bỏ qua tất cả
        </button>
      )}
    </SheetFrame>
  );
}
