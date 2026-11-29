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
import { Flame, MilestoneBurst } from '../components/StreakArt';
import { APP_NAME, CategoryRow, QuickAction, Wordmark } from '../components/Budget';
import { AddSheet, ReallocSheet } from '../components/Sheets';
import { ToastStack, useToasts } from '../components/Toasts';
import { ChatPage } from '../pages/ChatPage';
import { Link } from '../router';
import { connect, type DemoAccount, type DemoClient } from './client';
import { DEMO_USERS } from './snapshot';
import { clockVN, greetingVN, monthLabel } from './time';

type Tab = 'home' | 'chat';
type Sheet = { kind: 'add' } | { kind: 'realloc'; data: ReallocationSuggestResponse } | null;

/** /demo: giao diện điện thoại kiểu app ngân hàng. Desktop: đặt trong khung máy; mobile: toàn màn hình. */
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
  const [streak, setStreak] = useState<number | null>(null);
  const [celebrateFrom, setCelebrateFrom] = useState<number | null>(null);
  const [burst, setBurst] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [sheet, setSheet] = useState<Sheet>(null);
  const { toasts, toast, clear: clearToasts } = useToasts(4200);

  // /demo?account=demo1 mở thẳng tài khoản (link từ landing, kịch bản chấm)
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current) return; // StrictMode chạy effect 2 lần → chỉ clone 1 lần
    deepLinked.current = true;
    const a = new URLSearchParams(window.location.search).get('account');
    if (a === 'demo1' || a === 'demo2') void start(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      const [d, s] = await Promise.all([c.dashboard(), c.streak()]);
      setDash(d);
      setStreak(s.count);
      setCelebrateFrom(s.celebrateFrom);
      setTab('home');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      clearTimeout(slowTimer);
      setConnecting(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!client) return;
    const [d, s] = await Promise.all([client.dashboard(), client.streak()]);
    setDash(d);
    setStreak(s.count);
      setCelebrateFrom(s.celebrateFrom);
    if (s.justEarned) setBurst(s.justEarned);
  }, [client]);

  const clearBurst = useCallback(() => setBurst(null), []);

  const leave = () => {
    setAccount(null);
    setClient(null);
    setDash(null);
    setStreak(null);
    setCelebrateFrom(null);
    setSheet(null);
  };

  if (!account || (!client && !connecting && !error)) return <AccountPicker onPick={start} />;
  if (connecting || !client || !dash)
    return <Connecting slow={slow} error={error} onRetry={() => start(account)} onBack={leave} />;

  const mood = moodOf({ categories: dash.categories, totalLimit: dash.totalLimit, totalSpent: dash.totalSpent, streakDays: streak, celebrateFrom });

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
            onChat={() => { clearToasts(); setTab('chat'); }}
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
      <BottomNav tab={tab} onTab={(t) => { clearToasts(); setTab(t); }} onAdd={() => setSheet({ kind: 'add' })} />

      <ToastStack toasts={toasts} />
      {burst !== null && <MilestoneBurst days={burst} onDone={clearBurst} />}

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
            <button onClick={onRetry} className="press min-h-[44px] rounded-well bg-primary px-4 text-[15px] font-bold text-white">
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
      <section className="band relative overflow-hidden px-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))] text-white">
        <div className="relative flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-white/20 text-[15px] font-bold" aria-hidden>
            {name
              .split(' ')
              .map((w) => w[0])
              .join('')}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-white/80">{greetingVN()}</p>
            <p className="text-[16px] font-bold">{name}</p>
          </div>
          <button onClick={onSwitch} aria-label="Đổi tài khoản demo" className="grid h-10 w-10 place-items-center rounded-full bg-white/15 hover:bg-white/25">
            <Icon name="users" size={20} />
          </button>
        </div>
        <div className="relative mt-5 flex items-end gap-3">
          <span className="vi-halo -mb-2 shrink-0">
            <Vi mood={mood.mood} size={104} labelled={false} />
          </span>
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
        <div className="rounded-panel border border-line bg-white p-4 shadow-lift">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[13px] font-semibold text-body">{monthLabel(dash.month)} · còn chi được</p>
            {streak !== null && streak > 0 && (
              <p className="flex items-center gap-1 rounded-full bg-goldsoft px-2 py-0.5 text-[13px] font-bold text-goldink">
                <Flame size={16} /> {streak} ngày
              </p>
            )}
          </div>
          <p className={`num mt-1 text-[26px] font-extrabold tracking-[-0.02em] ${left < 0 ? 'text-danger' : 'text-heading'}`}>{formatVND(left)}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-well" aria-hidden>
            <div className="bar-in h-full rounded-full bg-gradient-to-r from-accent to-primary transition-[width] duration-700 ease-out" style={{ width: `${pct * 100}%` }} />
          </div>
          <p className="num mt-1.5 text-[12px] text-body">
            Đã chi {formatVND(dash.totalSpent)} / {formatVND(dash.totalLimit)}
          </p>
          <div className="mt-4 grid grid-cols-4 gap-1 border-t border-line pt-3">
            <QuickAction icon="plus" label="Thêm chi tiêu" onClick={onAdd} strong />
            <QuickAction icon="chat" label="Hỏi trợ lý" tone="mint" onClick={onChat} />
            <QuickAction icon="refresh" label="Khôi phục dữ liệu" tone="gold" onClick={onReset} />
            <QuickAction icon="users" label="Đổi tài khoản" tone="neutral" onClick={onSwitch} />
          </div>
        </div>
      </section>

      <section className="mt-5 px-4" aria-labelledby="cats-h">
        <h2 id="cats-h" className="px-1 text-[17px] font-bold">
          Danh mục
        </h2>
        <div className="mt-2 divide-y divide-line rounded-panel border border-line bg-white px-4 shadow-panel">
          {dash.categories.map((c: CategoryBudgetView, i: number) => (
            <CategoryRow
              key={c.key}
              c={c}
              index={i}
              onAction={c.status === 'over' ? () => onSuggest(c.key) : undefined}
              actionLabel="Xem gợi ý"
            />
          ))}
        </div>
      </section>
    </div>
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
          className="press -mt-6 grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-accent to-primary text-white shadow-cta ring-4 ring-white hover:brightness-110"
        >
          <Icon name="plus" size={26} />
        </button>
      </div>
      {item('chat', 'chat', 'Trợ lý')}
    </nav>
  );
}
