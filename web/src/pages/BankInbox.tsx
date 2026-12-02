import { useCallback, useEffect, useState } from 'react';
import { formatVND, type BankEventView, type BankSkipRequest, type CategoryKey } from '@app/shared';
import { parseAmount } from '../components/BudgetForm';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { Vi } from '../components/Vi';
import { Link } from '../router';

/** Giờ VN "08:00" từ thời điểm ISO. */
const hhmm = (iso: string) => new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(11, 16);
const todayVN = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
function dayWords(date: string): string {
  const t = todayVN();
  const y = new Date(Date.parse(`${t}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return date === t ? 'hôm nay' : date === y ? 'hôm qua' : `ngày ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

const SKIP: { reason: BankSkipRequest['reason']; label: string }[] = [
  { reason: 'own_transfer', label: 'Chuyển giữa tài khoản của mình' },
  { reason: 'duplicate', label: 'Đã ghi khoản này rồi' },
  { reason: 'not_spending', label: 'Không phải chi tiêu' },
];

/**
 * /bank-inbox: khoản số dư giảm từ ngân hàng liên kết chưa được ghi (#14, bản thử). Ngân hàng không báo giờ từng khoản
 * nên mỗi thẻ ghi "trong khoảng" giữa hai lần đồng bộ. Ví đoán mục chi từ các khoản chi trước đây, hoặc đoán đây là vài
 * khoản gộp lại; người dùng xác nhận, tách hay bỏ qua. Không có gì được ghi khi chưa bấm.
 */
export function BankInbox() {
  const { refresh, toast } = useApp();
  const [events, setEvents] = useState<BankEventView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setEvents((await api.bankEvents('pending')).events.filter((e) => e.direction === 'out'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // Tab "Ngân hàng" (Linh 02/12): trang giả lập giao dịch bên ngoài nằm trên thanh dưới, có nút lấy khoản mới ngay
  const [banks, setBanks] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const sync = useCallback(async (manual: boolean) => {
    setSyncing(true);
    try {
      const r = await api.bankSync();
      setBanks(r.banks);
      if (manual) toast(r.added.length > 0 ? `Có ${r.added.length} khoản mới từ ngân hàng` : 'Chưa có khoản mới. Máy chủ chỉ lấy khoản mới 30 giây một lần, thử lại sau nhé.', r.added.length > 0 ? 'ok' : 'info');
      await load();
    } catch (e) {
      if (manual) toast((e as Error).message, 'warn');
    } finally {
      setSyncing(false);
    }
  }, [load, toast]);
  useEffect(() => {
    void sync(false);
  }, [sync]);

  const done = (id: string, msg: string) => {
    setEvents((xs) => (xs ? xs.filter((x) => x.id !== id) : xs));
    toast(msg, 'ok');
    void refresh();
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Ngân hàng" large />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-10 pt-3">
        {banks === 0 ? (
          <div className="rounded-panel bg-white p-5 shadow-panel">
            <p className="text-[16px] font-bold">Chưa liên kết ngân hàng nào</p>
            <p className="mt-1 text-[14px] leading-snug text-body">Liên kết một tài khoản (bản thử) để Ví nhận các khoản chi ngoài MoMo, ví dụ quẹt thẻ hay chuyển khoản từ ngân hàng.</p>
            <Link href="/banks" className="press mt-3 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent">
              <Icon name="bank" size={18} /> Liên kết ngân hàng
            </Link>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void sync(true)}
              disabled={syncing || banks === null}
              className="press inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-60"
            >
              <Icon name="refresh" size={18} /> {syncing ? 'Đang lấy khoản mới…' : 'Lấy khoản mới từ ngân hàng'}
            </button>
            <Link href="/banks" aria-label="Quản lý ngân hàng đã liên kết" className="press grid h-11 w-11 shrink-0 place-items-center rounded-well bg-white text-heading shadow-panel hover:bg-blush">
              <Icon name="bank" size={20} />
            </Link>
          </div>
        )}
        {banks === 0 ? null : !events ? (
          <LoadState error={error} onRetry={() => void load()} what="khoản từ ngân hàng" />
        ) : events.length === 0 ? (
          <div className="flex flex-col items-center rounded-panel bg-white p-6 text-center shadow-panel">
            <Vi mood="celebrate" size={80} />
            <p className="mt-3 text-[16px] font-bold">Đã phân loại hết</p>
            <p className="mt-1 text-[14px] text-body">Khi số dư ngân hàng giảm, Ví sẽ đưa khoản đó vào đây để bạn xác nhận.</p>
            <Link href="/dashboard" className="press mt-4 inline-flex min-h-[44px] items-center rounded-well bg-primary px-5 text-[15px] font-bold text-white hover:bg-accent">
              Về Tổng quan
            </Link>
          </div>
        ) : (
          <>
            <p className="px-1 text-[13.5px] leading-snug text-body">
              Số dư ngân hàng giảm mà chưa có khoản chi nào khớp. Ví đoán sẵn mục chi, bạn chỉ cần xác nhận.
            </p>
            {events.map((e) => (
              <EventCard key={e.id} e={e} onDone={done} />
            ))}
            <p className="px-1 text-[12.5px] leading-snug text-body">Bản thử: số dư và các khoản ngân hàng ở đây là mô phỏng, chưa nối ngân hàng thật.</p>
          </>
        )}
      </div>
    </div>
  );
}

type Row = { amount: string; category: CategoryKey };

export function EventCard({ e, onDone }: { e: BankEventView; onDone: (id: string, msg: string) => void }) {
  const { dash, toast } = useApp();
  const cats = (dash?.categories ?? []).map((c) => ({ key: c.key, label: c.label }));
  const [mode, setMode] = useState<'idle' | 'edit' | 'skip'>('idle');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);

  async function classify(items: { amount: number; category: CategoryKey }[], msg: string) {
    setBusy(true);
    try {
      await api.bankClassify(e.id, items);
      onDone(e.id, msg);
    } catch (err) {
      setBusy(false);
      toast((err as Error).message, 'warn');
    }
  }
  async function skip(reason: BankSkipRequest['reason']) {
    setBusy(true);
    try {
      await api.bankSkip(e.id, reason);
      onDone(e.id, 'Đã bỏ qua khoản này');
    } catch (err) {
      setBusy(false);
      toast((err as Error).message, 'warn');
    }
  }
  const startEdit = (seed: Row[]) => {
    setRows(seed);
    setMode('edit');
  };
  const parsed = rows.map((r) => ({ amount: parseAmount(r.amount), category: r.category }));
  const sum = parsed.reduce((t, r) => t + (typeof r.amount === 'number' ? r.amount : 0), 0);
  const valid = rows.length > 0 && parsed.every((r) => typeof r.amount === 'number' && r.amount > 0) && sum === e.amount;
  const labelOf = (k: CategoryKey) => cats.find((c) => c.key === k)?.label ?? k;

  return (
    <article className="rounded-panel bg-white p-4 shadow-panel" aria-label={`Khoản ${formatVND(e.amount)} từ ${e.bankShort}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="num text-[22px] font-extrabold tracking-[-0.02em] text-heading">−{formatVND(e.amount)}</p>
          <p className="num mt-0.5 text-[13px] text-body">
            {e.bankShort} •••• {e.last4} · từ {hhmm(e.window_from)} tới {hhmm(e.window_to)} {dayWords(e.date)}
          </p>
        </div>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-well text-heading">
          <Icon name="bank" size={20} />
        </span>
      </div>
      {e.memo && <p className="mt-2 text-[13px] text-body">Nội dung: {e.memo}</p>}
      <p className="num mt-2 rounded-well bg-mintsoft/70 px-3 py-2 text-[13.5px] leading-snug text-mintink">{e.hint}</p>

      {mode === 'idle' && (
        <div className="mt-3 space-y-2">
          {e.guess && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void classify([{ amount: e.amount, category: e.guess!.category }], `Đã ghi ${formatVND(e.amount)} vào ${e.guess!.label}`)}
              className="press min-h-[48px] w-full rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-60"
            >
              Ghi vào {e.guess.label}
            </button>
          )}
          {e.maybe_parts && e.maybe_parts.length > 1 && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void classify(
                  e.maybe_parts!.map((p) => ({ amount: p.amount, category: p.category })),
                  `Đã ghi ${e.maybe_parts!.length} khoản: ${e.maybe_parts!.map((p) => `${p.label} ${formatVND(p.amount)}`).join(', ')}`,
                )
              }
              className={`press min-h-[48px] w-full rounded-well text-[15px] font-bold disabled:opacity-60 ${e.guess ? 'border border-line bg-white text-heading hover:border-primary/40 hover:text-primary' : 'bg-primary text-white shadow-cta hover:bg-accent'}`}
            >
              Tách theo gợi ý: {e.maybe_parts.map((p) => `${p.label} ${formatVND(p.amount)}`).join(' + ')}
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                startEdit(
                  e.maybe_parts?.length
                    ? e.maybe_parts.map((p) => ({ amount: String(p.amount), category: p.category }))
                    : [{ amount: String(e.amount), category: e.guess?.category ?? (cats[0]?.key as CategoryKey) }],
                )
              }
              className="min-h-[44px] rounded-well bg-well text-[14px] font-semibold text-heading hover:bg-blush hover:text-primary"
            >
              Chọn mục khác / tách
            </button>
            <button type="button" disabled={busy} onClick={() => setMode('skip')} className="min-h-[44px] rounded-well bg-well text-[14px] font-semibold text-heading hover:bg-blush hover:text-primary">
              Không phải khoản chi
            </button>
          </div>
        </div>
      )}

      {mode === 'skip' && (
        <div className="mt-3">
          <p className="text-[13.5px] font-semibold text-heading">Khoản này là gì?</p>
          <div className="mt-2 space-y-2">
            {SKIP.map((s) => (
              <button
                key={s.reason}
                type="button"
                disabled={busy}
                onClick={() => void skip(s.reason)}
                className="min-h-[44px] w-full rounded-well border border-line bg-white px-3 text-left text-[14px] font-semibold text-heading hover:border-primary/40 hover:text-primary disabled:opacity-60"
              >
                {s.label}
              </button>
            ))}
            <button type="button" onClick={() => setMode('idle')} className="min-h-[40px] w-full rounded-well text-[14px] font-semibold text-body hover:bg-well">
              Quay lại
            </button>
          </div>
        </div>
      )}

      {mode === 'edit' && (
        <form
          className="mt-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (!valid) return;
            const items = parsed.map((r) => ({ amount: r.amount as number, category: r.category }));
            void classify(items, items.length === 1 ? `Đã ghi ${formatVND(e.amount)} vào ${labelOf(items[0]!.category)}` : `Đã ghi ${items.length} khoản`);
          }}
        >
          <p className="text-[13.5px] font-semibold text-heading">Ghi thành một hoặc nhiều khoản (tối đa 5), tổng phải bằng {formatVND(e.amount)}</p>
          <ul className="mt-2 space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="flex items-center gap-2">
                <select
                  value={r.category}
                  onChange={(ev) => setRows((xs) => xs.map((x, j) => (j === i ? { ...x, category: ev.target.value as CategoryKey } : x)))}
                  aria-label={`Mục chi khoản ${i + 1}`}
                  className="min-h-[44px] min-w-0 flex-1 rounded-well border border-line bg-white px-2 text-[14px] text-heading"
                >
                  {cats.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  value={r.amount}
                  inputMode="numeric"
                  onChange={(ev) => setRows((xs) => xs.map((x, j) => (j === i ? { ...x, amount: ev.target.value } : x)))}
                  aria-label={`Số tiền khoản ${i + 1}`}
                  className="num min-h-[44px] w-[110px] rounded-well border border-line bg-white px-2 text-right text-[14px] font-semibold text-heading"
                />
                {rows.length > 1 && (
                  <button type="button" onClick={() => setRows((xs) => xs.filter((_, j) => j !== i))} aria-label={`Bỏ khoản ${i + 1}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-body hover:bg-well">
                    <Icon name="x" size={18} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-2 flex items-center justify-between gap-2">
            {rows.length < 5 ? (
              <button
                type="button"
                onClick={() => setRows((xs) => [...xs, { amount: String(Math.max(0, e.amount - sum)), category: (cats[0]?.key ?? 'other') as CategoryKey }])}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-full px-2 text-[14px] font-semibold text-primary hover:bg-blush"
              >
                <Icon name="plus" size={16} /> Thêm khoản
              </button>
            ) : (
              <span />
            )}
            <span className={`num text-[13px] font-semibold ${sum === e.amount ? 'text-successink' : 'text-cautionink'}`}>
              {sum === e.amount ? 'Đã khớp tổng' : sum < e.amount ? `Còn thiếu ${formatVND(e.amount - sum)}` : `Dư ${formatVND(sum - e.amount)}`}
            </span>
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setMode('idle')} className="min-h-[44px] rounded-well px-4 text-[14px] font-bold text-body hover:bg-well">
              Hủy
            </button>
            <button disabled={!valid || busy} className="press min-h-[44px] flex-1 rounded-well bg-primary text-[15px] font-bold text-white hover:bg-accent disabled:opacity-50">
              {busy ? 'Đang ghi…' : 'Ghi các khoản này'}
            </button>
          </div>
        </form>
      )}
    </article>
  );
}

/** Khoản ngân hàng trả về trong chat ("phân loại giúp mình mấy khoản ngân hàng", QC vòng 6 W2): cùng thẻ với /bank-inbox. */
export function ChatBankCards({ events, onResolved }: { events: BankEventView[]; onResolved: (id: string) => void }) {
  const { toast, refresh } = useApp();
  return (
    <div className="mt-2 w-full max-w-[92%] space-y-2">
      {events.map((e) => (
        <EventCard
          key={e.id}
          e={e}
          onDone={(id, msg) => {
            toast(msg, 'ok');
            void refresh();
            onResolved(id);
          }}
        />
      ))}
      <Link href="/bank-inbox" className="inline-flex min-h-[44px] items-center gap-1 px-1 text-[13.5px] font-semibold text-primary hover:underline">
        Mở tất cả khoản từ ngân hàng <Icon name="chevron-right" size={14} />
      </Link>
    </div>
  );
}
