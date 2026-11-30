import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { formatVND, type CategoryKey, type TransactionsResponse, type TransactionView } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { reallocationHref } from '../app/links';
import { viewMonthOf } from '../app/month';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { AddSheet } from '../components/Sheets';
import { Vi } from '../components/Vi';
import { monthSlash, monthVN, todayVN } from '../demo/time';
import { navigate, useLocation } from '../router';
import { MonthSwitch } from './Dashboard';

const DAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

/** '2026-11-27' → 'Hôm nay' / 'Hôm qua' / 'Thứ sáu, 27/11'. */
function dayLabel(date: string, today: string): string {
  const d = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  const t = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const diff = Math.round((t - d) / 86_400_000);
  if (diff === 0) return 'Hôm nay';
  if (diff === 1) return 'Hôm qua';
  return `${DAY_NAMES[new Date(d).getUTCDay()]}, ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/**
 * /transactions: lịch sử khoản chi theo tháng, nhóm theo ngày, lọc theo danh mục.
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
        <section className="border-b border-line bg-white px-4 pb-3 pt-3">
          <MonthSwitch month={month} current={current} payday={dash?.period?.payday} onChange={(m) => navigate(m === current ? '/transactions' : `/transactions?month=${m}`, { replace: true })} />
          {shown && (
            <p className="num mt-1 text-center text-[13px] text-body" aria-live="polite">
              {filter ? `${cats.find((c) => c.key === filter)?.label ?? ''}: ` : 'Tổng chi '}
              <span className="font-bold text-heading">{formatVND(total)}</span> · {items.length} khoản
            </p>
          )}
          {cats.length > 1 && (
            <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Lọc theo danh mục">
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

        {!shown ? (
          <LoadState error={error} onRetry={() => void load()} what="giao dịch" />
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
                <ul className="mt-1.5 divide-y divide-line rounded-panel border border-line bg-white shadow-panel">
                  {d.items.map((t) => (
                    <li key={t.id}>
                      <Row t={t} onEdit={editable ? () => setEditing(t) : undefined} />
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
            const r = await api.updateTransaction(editing.id, { amount, category, ...extra });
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
                  await api.addTransaction(t.amount, t.category, { merchant: t.merchant ?? undefined, date: t.date, description: t.description ?? undefined });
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

function Row({ t, onEdit }: { t: TransactionView; onEdit?: () => void }) {
  const title = t.merchant ?? t.label;
  const sub = [t.merchant ? t.label : null, t.description].filter(Boolean).join(' · ');
  const body = (
    <>
      <span className="tile-soft grid h-10 w-10 shrink-0 place-items-center rounded-well bg-well text-heading">
        <Icon name={t.icon} size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-heading">{title}</span>
        {sub && <span className="block truncate text-[12.5px] text-body">{sub}</span>}
      </span>
      <span className="num shrink-0 text-[15px] font-bold text-heading">−{formatVND(t.amount)}</span>
    </>
  );
  const cls = 'flex w-full items-center gap-3 px-4 py-3 text-left';
  return onEdit ? (
    <button onClick={onEdit} aria-label={`Sửa ${title} ${formatVND(t.amount)}`} className={`${cls} transition-colors duration-150 hover:bg-well/70 active:bg-well`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
