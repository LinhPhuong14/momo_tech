import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { formatVND, type CategoryKey, type TransactionsResponse, type TransactionView } from '@app/shared';
import { api, ApiRequestError } from '../api';
import { useApp } from '../app/AppContext';
import { captureSourceOf } from '../app/voiceLog';
import { reallocationHref } from '../app/links';
import { viewMonthOf } from '../app/month';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { AddSheet } from '../components/Sheets';
import { Vi } from '../components/Vi';
import { dayLabel, monthSlash, monthVN, todayVN } from '../demo/time';
import { navigate, useLocation } from '../router';
import { MonthSwitch } from './Dashboard';

/**
 * /transactions: lịch sử khoản chi theo tháng, nhóm theo ngày, lọc theo mục chi.
 * Tháng này: chạm một khoản để sửa hoặc xoá (xoá có Hoàn tác). Tháng đã qua chỉ để xem (FLOW 2.3).
 */
export function Transactions() {
  const { dash, refresh, toast, openAdd } = useApp();
  const { query } = useLocation();
  const current = dash?.month ?? monthVN();
  const month = viewMonthOf(query.get('month'), current);
  const back = month === current ? '/dashboard' : `/dashboard?month=${month}`;

  const [data, setData] = useState<TransactionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CategoryKey | null>(null);
  const [editing, setEditing] = useState<TransactionView | null>(null);
  // Vừa ghi bằng lời / ảnh: thẻ xác nhận các khoản mới (?new=id,id&src=voice), có hoàn tác.
  const freshIds = useMemo(() => new Set((query.get('new') ?? '').split(',').filter(Boolean)), [query]);
  const freshSrc = query.get('src');
  const [receiptOpen, setReceiptOpen] = useState(true);
  const [undoing, setUndoing] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.transactions(month));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [month]);
  // dash đổi sau mỗi lần thêm / sửa / xoá (refresh()) → tải lại danh sách
  useEffect(() => {
    void load();
  }, [load, dash]);
  useEffect(() => setFilter(null), [month]);

  const shown = data?.month === month ? data : null;
  const cats = useMemo(() => {
    const m = new Map<CategoryKey, { key: CategoryKey; label: string; icon: string; total: number }>();
    for (const t of shown?.items ?? []) {
      const c = m.get(t.category) ?? { key: t.category, label: t.label, icon: t.icon, total: 0 };
      c.total += t.amount;
      m.set(t.category, c);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [shown]);
  const items = (shown?.items ?? []).filter((t) => !filter || t.category === filter);
  const total = items.reduce((s, t) => s + t.amount, 0);
  const days = useMemo(() => {
    const g: { date: string; total: number; items: TransactionView[] }[] = [];
    for (const t of items) {
      const last = g[g.length - 1];
      if (last?.date === t.date) {
        last.items.push(t);
        last.total += t.amount;
      } else g.push({ date: t.date, total: t.amount, items: [t] });
    }
    return g;
  }, [items]);
  const today = todayVN();
  const editable = shown?.editable ?? false;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Lịch sử giao dịch"
        back={back}
        aside={
          editable && (
            <button onClick={openAdd} aria-label="Thêm khoản chi" className="grid h-10 w-10 place-items-center rounded-full text-primary hover:bg-blush">
              <Icon name="plus" size={22} />
            </button>
          )
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto pb-8">
        <section className="px-4 pb-2 pt-1">
          <MonthSwitch month={month} current={current} payday={dash?.period?.payday} onChange={(m) => navigate(m === current ? '/transactions' : `/transactions?month=${m}`, { replace: true })} />
          {shown && (
            <p className="num mt-1 text-center text-[13px] text-body" aria-live="polite">
              {filter ? `${cats.find((c) => c.key === filter)?.label ?? ''}: ` : 'Tổng chi '}
              <span className="font-bold text-heading">{formatVND(total)}</span> · {items.length} khoản
            </p>
          )}
          {cats.length > 1 && (
            <div className="scroll-fade-x no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Lọc theo mục chi">
              <Chip active={!filter} onClick={() => setFilter(null)}>
                Tất cả
              </Chip>
              {cats.map((c) => (
                <Chip key={c.key} active={filter === c.key} onClick={() => setFilter(filter === c.key ? null : c.key)}>
                  <Icon name={c.icon} size={15} /> {c.label}
                </Chip>
              ))}
            </div>
          )}
        </section>

        {shown && receiptOpen && freshIds.size > 0 && (
          <CaptureReceipt
            items={shown.items.filter((t) => freshIds.has(t.id))}
            source={freshSrc}
            undoing={undoing}
            onClose={() => setReceiptOpen(false)}
            onUndo={async (list) => {
              setUndoing(true);
              try {
                for (const t of list) await api.deleteTransaction(t.id);
                await refresh();
                setReceiptOpen(false);
                toast(`Đã hoàn tác ${list.length} khoản`, 'info');
              } catch (e) {
                toast((e as Error).message, 'warn');
              } finally {
                setUndoing(false);
              }
            }}
          />
        )}

        {!shown ? (
          <LoadState error={error} onRetry={() => void load()} what="khoản chi" />
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center px-8 py-12 text-center">
            <Vi mood="calm" size={96} labelled={false} />
            <p className="mt-4 text-[16px] font-bold">{editable ? 'Chưa có khoản chi nào tháng này' : `Tháng ${monthSlash(month)} không có khoản chi`}</p>
            {editable && (
              <>
                <p className="mt-1 text-[14px] text-body">Ghi khoản đầu tiên để Ví bắt đầu theo dõi ngân sách cùng bạn.</p>
                <button onClick={openAdd} className="press mt-5 min-h-[44px] rounded-well bg-primary px-5 text-[15px] font-bold text-white shadow-cta hover:bg-accent">
                  Thêm khoản chi
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            {!editable && <p className="mx-4 mt-3 rounded-well bg-well px-3 py-2 text-[13px] text-body">Tháng đã qua chỉ để xem lại, không sửa hay xoá khoản chi.</p>}
            {days.map((d, i) => (
              <section key={`${month}-${filter}-${d.date}`} className="rise-in mt-4 px-4" style={{ '--i': i } as CSSProperties} aria-label={dayLabel(d.date, today)}>
                <div className="flex items-baseline justify-between px-1">
                  <h2 className="text-[13px] font-bold text-body">{dayLabel(d.date, today)}</h2>
                  <p className="num text-[13px] text-body">{formatVND(d.total)}</p>
                </div>
                <ul className="mt-1.5 divide-y divide-line rounded-panel bg-white shadow-panel">
                  {d.items.map((t) => (
                    <li key={t.id}>
                      <Row t={t} fresh={freshIds.has(t.id)} onEdit={editable ? () => setEditing(t) : undefined} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>

      {editing && dash && (
        <AddSheet
          categories={dash.categories}
          initial={editing}
          periodStart={dash.period?.start}
          onClose={() => setEditing(null)}
          onSubmit={async (amount, category, extra) => {
            let r;
            try {
              r = await api.updateTransaction(editing.id, { amount, category, ...extra, version: editing.version });
            } catch (e) {
              // Đã sửa ở tab hoặc máy khác (QC 20 kịch bản, S13): tải lại danh sách và nhận phiên bản mới; sheet giữ số
              // người dùng vừa nhập, bấm Lưu lần nữa là cố ý ghi đè.
              if (e instanceof ApiRequestError && e.code === 'edit_conflict') {
                const fresh = await api.transactions(month).catch(() => null);
                if (fresh) {
                  setData(fresh);
                  const now = fresh.items.find((t) => t.id === editing.id);
                  setEditing(now ?? null);
                  if (!now) toast('Khoản này vừa bị xoá ở nơi khác.', 'warn');
                }
                throw new Error(`${e.message} Danh sách đã tải lại. Bấm Lưu lần nữa để ghi đè bằng nội dung của bạn, hoặc đóng lại để xem bản mới.`);
              }
              throw e;
            }
            await refresh();
            // Sửa làm vượt → mở màn tái phân bổ như khi thêm (US-03 rule 2)
            if (r.alert?.level === 'over') return navigate(reallocationHref(category));
            setEditing(null);
            if (r.alert) toast(r.alert.message, 'warn', { label: 'Xem gợi ý', onClick: () => navigate(reallocationHref(category)) });
            else toast('Đã lưu thay đổi', 'ok');
          }}
          onDelete={async () => {
            const t = editing;
            await api.deleteTransaction(t.id);
            await refresh();
            setEditing(null);
            toast(`Đã xoá ${formatVND(t.amount)} · ${t.merchant ?? t.label}`, 'info', {
              label: 'Hoàn tác',
              onClick: async () => {
                try {
                  await api.addTransaction(t.amount, t.category, { merchant: t.merchant ?? undefined, date: t.date, description: t.description ?? undefined, confirm_large: true });
                  await refresh();
                  toast('Đã khôi phục khoản chi', 'ok');
                } catch (e) {
                  toast((e as Error).message, 'warn');
                }
              },
            });
          }}
        />
      )}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`press inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-[13px] font-semibold ${
        active ? 'border-primary bg-blush text-primary' : 'border-line bg-white text-heading hover:border-primary/40'
      }`}
    >
      {children}
    </button>
  );
}

function Row({ t, onEdit, fresh = false }: { t: TransactionView; onEdit?: () => void; fresh?: boolean }) {
  const title = t.merchant ?? t.label;
  const sub = [t.merchant ? t.label : null, t.description].filter(Boolean).join(' · ');
  const src = captureSourceOf(t.id);
  const body = (
    <>
      <span className="tile-soft grid h-10 w-10 shrink-0 place-items-center rounded-well bg-well text-heading">
        <Icon name={t.icon} size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-heading">{title}</span>
        {(sub || src) && (
          <span className="flex items-center gap-1.5 truncate text-[12.5px] text-body">
            {src === 'voice' && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-blush px-1.5 py-px text-[12px] font-semibold text-primary">
                <Icon name="mic" size={11} /> Giọng nói
              </span>
            )}
            {src === 'photo' && <span className="shrink-0 rounded-full bg-well px-1.5 py-px text-[12px] font-semibold text-heading">Ảnh hoá đơn</span>}
            <span className="truncate">{sub}</span>
          </span>
        )}
      </span>
      <span className="num shrink-0 text-[15px] font-bold text-heading">−{formatVND(t.amount)}</span>
    </>
  );
  const cls = `flex w-full items-center gap-3 px-4 py-3 text-left ${fresh ? 'bg-mintsoft/60' : ''}`;
  return onEdit ? (
    <button onClick={onEdit} aria-label={`Sửa khoản ${title} ${formatVND(t.amount)}, ngày ${t.date.slice(8, 10)}/${t.date.slice(5, 7)}`} className={`${cls} transition-colors duration-150 hover:bg-well/70 active:bg-well`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Thẻ xác nhận sau khi ghi bằng giọng nói / ảnh: liệt kê các khoản vừa lưu, tổng tiền, hoàn tác cả loạt. */
function CaptureReceipt({
  items,
  source,
  undoing,
  onClose,
  onUndo,
}: {
  items: TransactionView[];
  source: string | null;
  undoing: boolean;
  onClose: () => void;
  onUndo: (items: TransactionView[]) => Promise<void>;
}) {
  if (items.length === 0) return null;
  const total = items.reduce((s, t) => s + t.amount, 0);
  const how = source === 'voice' ? 'bằng giọng nói' : source === 'photo' ? 'từ ảnh hoá đơn' : 'bằng lời';
  return (
    <section className="rise-in mx-4 mt-3 rounded-panel bg-white p-4 shadow-panel" role="status" aria-label="Các khoản vừa ghi">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-mintsoft text-mintink">
          <Icon name={source === 'voice' ? 'mic' : 'check'} size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-heading">
            Đã ghi {items.length} khoản {how}
          </p>
          <p className="num text-[13px] text-body">Tổng {formatVND(total)} · đã cập nhật ngân sách</p>
        </div>
        <button onClick={onClose} aria-label="Đóng" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-body hover:bg-well">
          <Icon name="x" size={16} />
        </button>
      </div>
      <ul className="mt-3 space-y-1.5">
        {items.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-2 rounded-well bg-well px-3 py-2 text-[13.5px]">
            <span className="min-w-0 truncate text-heading">
              {t.description || t.merchant || t.label} <span className="text-body">· {t.label}</span>
            </span>
            <span className="num shrink-0 font-semibold text-heading">{formatVND(t.amount)}</span>
          </li>
        ))}
      </ul>
      <button
        onClick={() => void onUndo(items)}
        disabled={undoing}
        className="mt-3 min-h-[40px] w-full rounded-well border border-line bg-white text-[13.5px] font-semibold text-heading hover:border-primary/40 hover:text-primary disabled:opacity-50"
      >
        {undoing ? 'Đang hoàn tác…' : 'Hoàn tác cả loạt'}
      </button>
    </section>
  );
}

