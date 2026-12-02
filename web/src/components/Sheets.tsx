import type { CaptureSource } from '../app/voiceLog';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatVND, isFixedCost, type CategoryBudgetView, type GroupReasonCode, type CategoryKey, type ParsedTransaction, type ReallocationSuggestResponse, type SimulateSpendResponse, type TransactionView } from '@app/shared';
import { api, ApiRequestError, type TransactionExtra } from '../api';
import { QuickCapture, SimResult } from './AssistSheet';
import { GroupGuardNotice, useGroupGuard } from './GroupGuard';
import { todayVN } from '../demo/time';
import { Icon } from './Icon';
import { Vi } from './Vi';
import { useBackToClose } from '../router';

/** Bottom sheet dùng chung cho /demo và app: thêm / sửa khoản chi (FLOW 2.2), gỡ phần vượt (FLOW 3.2–3.4). */

// ───────── Sheet thêm chi tiêu ─────────

export function SheetFrame({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  useBackToClose(onClose);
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

/** /demo giữ 390.000đ cho kịch bản chấm (bữa lẩu làm vượt Ăn uống); app dùng các mức thường gặp (QC 01/12). */
const DEMO_PRESETS = [50_000, 100_000, 390_000];
const APP_PRESETS = [30_000, 50_000, 100_000, 200_000];
const digits = (s: string) => Number(s.replace(/\D/g, '').slice(0, 10)) || 0;

const field =
  'mt-1 min-h-[44px] w-full rounded-well border border-line bg-canvas px-3 text-base text-heading outline-none placeholder:text-body/70 focus:border-primary';

export function AddSheet({
  categories,
  details = false,
  initial,
  onClose,
  onSubmit,
  onDelete,
  periodStart,
  assistant = false,
  onSaveMany,
}: {
  categories: Pick<CategoryBudgetView, 'key' | 'label' | 'icon'>[];
  /** Ngày đầu kỳ ngân sách (theo ngày lương); thiếu = ngày 1 của tháng. */
  periodStart?: string;
  /** true (app): gợi ý danh mục, "Tính thử" trước khi chi, ghi bằng lời / ảnh hoá đơn. /demo giữ nguyên. */
  assistant?: boolean;
  /** Lưu các khoản đã tách từ câu nói / ảnh (chế độ "Ghi bằng lời"). */
  onSaveMany?: (items: ParsedTransaction[], source: CaptureSource) => Promise<void>;
  /** true (app): thêm Tên nơi, Ngày, Ghi chú theo FLOW 2.2. /demo giữ sheet gọn cho kịch bản chấm. */
  details?: boolean;
  /** Có thì sheet ở chế độ sửa: điền sẵn, luôn có các ô chi tiết, gửi cả ô trống (để xoá tên nơi / ghi chú). */
  initial?: TransactionView;
  onClose: () => void;
  onSubmit: (amount: number, category: CategoryKey, extra: TransactionExtra) => Promise<void>;
  /** Chỉ ở chế độ sửa: nút xoá, chạm hai lần mới xoá. */
  onDelete?: () => Promise<void>;
}) {
  const today = todayVN();
  const editing = !!initial;
  const withDetails = details || editing;
  const [amount, setAmount] = useState(initial?.amount ?? 0);
  const [category, setCategory] = useState<CategoryKey>(initial?.category ?? 'food');
  const [merchant, setMerchant] = useState(initial?.merchant ?? '');
  const [date, setDate] = useState(initial?.date ?? today);
  const [note, setNote] = useState(initial?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** Máy chủ hỏi lại vì số tiền lớn bất thường (409 unusual_amount, QC 20 kịch bản, S17): câu hỏi, và cờ gửi lại kèm xác nhận. */
  const [large, setLarge] = useState<string | null>(null);
  const confirmLarge = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [mode, setMode] = useState<'form' | 'words'>('form');
  const [picked, setPicked] = useState(editing);
  const [suggested, setSuggested] = useState<{ key: CategoryKey; label: string } | null>(null);
  const [sim, setSim] = useState<SimulateSpendResponse | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  // Ghi bù được 3 ngày cuối kỳ trước (QC 20 kịch bản, S20; khớp BACKFILL_DAYS ở API).
  const startOfPeriod = periodStart ?? `${today.slice(0, 7)}-01`;
  const minDate = shiftDay(startOfPeriod, -BACKFILL_DAYS);
  const smart = assistant && !editing;
  const inputRef = useRef<HTMLInputElement>(null);
  // Chuỗi chung: cảnh báo khi khoản này làm mình vượt hạn mức nhóm lần đầu trong ngày.
  const guard = useGroupGuard(smart, today);
  const [askEx, setAskEx] = useState(false);
  const [exReason, setExReason] = useState<GroupReasonCode>('treat');
  const crossing = !!guard && amount > 0 && date === today && !isFixedCost(category) && guard.spent <= guard.cap && guard.spent + amount > guard.cap;
  useEffect(() => {
    if (!editing && mode === 'form') inputRef.current?.focus({ preventScroll: true });
  }, [editing, mode]);
  // Gợi ý danh mục theo tên nơi / ghi chú (luật → lịch sử → LLM ở server); người dùng đã tự chọn thì thôi.
  useEffect(() => {
    if (!smart || picked || (!merchant.trim() && !note.trim())) return;
    const t = setTimeout(() => {
      api.categorize(merchant.trim(), note.trim()).then(
        (r) => {
          if (r.category && r.label && categories.some((c) => c.key === r.category)) {
            setCategory(r.category);
            setSuggested({ key: r.category, label: r.label });
          }
        },
        () => undefined,
      );
    }, 400);
    return () => clearTimeout(t);
  }, [smart, picked, merchant, note, categories]);
  useEffect(() => setSim(null), [amount, category]);
  // Danh mục của khoản cũ đã bị xoá khỏi ngân sách: vẫn hiện để không đổi danh mục ngoài ý muốn.
  const options = initial && !categories.some((c) => c.key === initial.category) ? [...categories, { key: initial.category, label: initial.label, icon: initial.icon }] : categories;

  return (
    <SheetFrame title={editing ? 'Sửa khoản chi' : 'Thêm khoản chi'} onClose={onClose}>
      {smart && onSaveMany && (
        <div role="tablist" aria-label="Cách nhập" className="mt-3 grid grid-cols-2 gap-1 rounded-well bg-well p-1">
          {(
            [
              ['form', 'Nhập số'],
              ['words', 'Ghi bằng lời'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              role="tab"
              type="button"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`min-h-[38px] rounded-[10px] text-[14px] font-bold ${mode === m ? 'bg-white text-heading shadow-panel' : 'text-body hover:text-heading'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {mode === 'words' && onSaveMany ? (
        <QuickCapture categories={categories} today={today} minDate={minDate} onSave={onSaveMany} />
      ) : (
      <form
        ref={formRef}
        className="mt-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (amount <= 0) return setErr('Nhập số tiền lớn hơn 0đ');
          if (withDetails && (!date || date > today || date < minDate)) return setErr(`Chọn ngày từ ${minDate.slice(8, 10)}/${minDate.slice(5, 7)} tới hôm nay`);
          setBusy(true);
          setErr(null);
          const extra: TransactionExtra = editing
            ? { merchant: merchant.trim(), date, description: note.trim() }
            : details
              ? {
                  merchant: merchant.trim() || undefined,
                  date: date === today ? undefined : date,
                  description: note.trim() || undefined,
                  ...(suggested ? { suggested_category: suggested.key } : {}),
                }
              : {};
          if (!editing && confirmLarge.current) extra.confirm_large = true;
          confirmLarge.current = false;
          setLarge(null);
          try {
            if (crossing && askEx && !guard!.requested && guard!.exceptionsLeft > 0) await api.requestException({ reason_code: exReason });
            await onSubmit(amount, category, extra);
          } catch (x) {
            if (x instanceof ApiRequestError && x.code === 'unusual_amount') setLarge(x.message);
            else setErr((x as Error).message);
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
            onChange={(e) => {
              setAmount(digits(e.target.value));
              setLarge(null);
            }}
            placeholder="0"
            className="num min-w-0 flex-1 bg-transparent text-[32px] font-extrabold tracking-[-0.02em] text-heading outline-none placeholder:text-line"
          />
          <span className="text-[22px] font-bold text-body">đ</span>
        </div>
        <div className="mt-3 flex gap-2">
          {(details ? APP_PRESETS : DEMO_PRESETS).map((p) => (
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
          <legend className="text-[13px] font-semibold text-body">Mục chi</legend>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {options.map((c) => (
              <label
                key={c.key}
                className={`flex cursor-pointer flex-col items-center gap-1 rounded-well border px-1 py-2.5 text-center text-[12.5px] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                  category === c.key ? 'border-primary bg-blush text-primary' : 'border-line text-heading'
                }`}
              >
                <input
                  type="radio"
                  name="cat"
                  value={c.key}
                  checked={category === c.key}
                  onChange={() => {
                    setCategory(c.key);
                    setPicked(true);
                  }}
                  className="sr-only"
                />
                <Icon name={c.icon} size={20} />
                <span className="text-balance leading-tight">{c.label}</span>
              </label>
            ))}
          </div>
          {smart && suggested && !picked && category === suggested.key && (
            <p className="mt-2 text-[12.5px] font-semibold text-mintink" aria-live="polite">
              Ví gợi ý {suggested.label} theo tên nơi / ghi chú. Chạm mục chi khác để đổi.
            </p>
          )}
        </fieldset>
        {withDetails && (
          <div className="mt-4 grid grid-cols-2 gap-x-2 gap-y-3">
            <label className="text-[13px] font-semibold text-body">
              Tên nơi <span className="font-normal">(tùy chọn)</span>
              <input value={merchant} onChange={(e) => setMerchant(e.target.value)} maxLength={100} placeholder="Grab Food" autoComplete="off" className={field} />
            </label>
            <label className="text-[13px] font-semibold text-body">
              Ngày
              <input
                type="date"
                value={date}
                min={minDate}
                max={today}
                required
                onChange={(e) => setDate(e.target.value)}
                className={`num ${field}`}
              />
              {date && date < startOfPeriod && <span className="mt-1 block text-[12px] font-normal text-goldink">Khoản này tính vào tháng trước.</span>}
            </label>
            <label className="col-span-2 text-[13px] font-semibold text-body">
              Ghi chú <span className="font-normal">(tùy chọn)</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Cơm trưa" autoComplete="off" className={field} />
            </label>
          </div>
        )}
        {crossing && <GroupGuardNotice g={guard!} amount={amount} ask={askEx} onAsk={setAskEx} reason={exReason} onReason={setExReason} />}
        {sim && <SimResult r={sim} />}
        {err && (
          <p role="alert" className="mt-3 text-[14px] font-semibold text-danger">
            {err}
          </p>
        )}
        {large && (
          <div role="alertdialog" aria-labelledby="large-q" className="mt-3 rounded-well border border-gold/40 bg-goldsoft p-3">
            <p id="large-q" className="num text-[14px] font-semibold leading-snug text-heading">
              {large}
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setLarge(null);
                  inputRef.current?.focus();
                  inputRef.current?.select();
                }}
                className="press min-h-[44px] rounded-well border border-line bg-white text-[14px] font-bold text-heading hover:border-primary/40"
              >
                Sửa số tiền
              </button>
              <button
                type="button"
                onClick={() => {
                  confirmLarge.current = true;
                  formRef.current?.requestSubmit();
                }}
                className="press min-h-[44px] rounded-well bg-primary text-[14px] font-bold text-white hover:bg-accent"
              >
                Đúng, vẫn ghi
              </button>
            </div>
          </div>
        )}
        <div className={smart ? 'mt-5 grid grid-cols-[auto_1fr] gap-2' : 'mt-5'}>
          {smart && (
            <button
              type="button"
              disabled={simBusy || busy}
              onClick={async () => {
                if (amount <= 0) return setErr('Nhập số tiền để tính thử');
                setSimBusy(true);
                setErr(null);
                try {
                  setSim(await api.simulate(amount, category));
                } catch (x) {
                  setErr((x as Error).message);
                } finally {
                  setSimBusy(false);
                }
              }}
              className="min-h-[48px] rounded-well border border-primary/40 px-4 text-[15px] font-bold text-primary hover:bg-blush disabled:opacity-60"
            >
              {simBusy ? 'Đang tính…' : 'Tính thử'}
            </button>
          )}
          <button
            disabled={busy}
            className="press min-h-[48px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta transition-colors hover:bg-accent disabled:opacity-60"
          >
            {busy ? 'Đang lưu…' : editing ? 'Lưu thay đổi' : 'Thêm khoản chi'}
          </button>
        </div>
        {onDelete && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (!confirmDelete) return setConfirmDelete(true);
              setBusy(true);
              setErr(null);
              try {
                await onDelete();
              } catch (x) {
                setErr((x as Error).message);
                setBusy(false);
                setConfirmDelete(false);
              }
            }}
            onBlur={() => setConfirmDelete(false)}
            className={`mt-2 min-h-[44px] w-full rounded-well text-[15px] font-bold transition-colors disabled:opacity-60 ${confirmDelete ? 'bg-danger text-white' : 'text-danger hover:bg-danger/10'}`}
          >
            {confirmDelete ? 'Chạm lần nữa để xoá' : 'Xoá khoản chi'}
          </button>
        )}
      </form>
      )}
    </SheetFrame>
  );
}

// ───────── Sheet tái phân bổ ─────────

export type Suggestion = ReallocationSuggestResponse['suggestions'][number];

export function ReallocSheet({
  data,
  onClose,
  onApply,
  onDismiss,
  onAdjust,
}: {
  data: ReallocationSuggestResponse;
  onClose: () => void;
  onApply: (s: Suggestion) => Promise<void>;
  onDismiss: () => Promise<void>;
  /** Có thì nút "Điều chỉnh tổng ngân sách" mở /budget/setup; không có thì hiện "(sắp có)". */
  onAdjust?: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const label = data.suggestions[0]?.toLabel ?? 'Mục chi';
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
              {label} vượt <span className="num text-danger">{formatVND(data.excess)}</span>. Chọn mục lấy tiền để bù:
            </>
          ) : (
            'Mục chi này không còn vượt ngân sách.'
          )}
        </p>
      </div>
      {data.noSource ? (
        <div className="mt-4 rounded-well bg-well p-4">
          <p className="text-[15px] font-bold">Các mục khác cũng không còn dư</p>
          <button
            onClick={onAdjust}
            disabled={!onAdjust}
            className="mt-3 min-h-[44px] w-full rounded-well border border-line bg-white text-[15px] font-bold text-body enabled:text-primary enabled:hover:border-primary/40"
          >
            Điều chỉnh tổng ngân sách tháng này{onAdjust ? '' : ' (sắp có)'}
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

/** Số ngày trước đầu kỳ vẫn ghi bù được (giống BACKFILL_DAYS ở API). */
const BACKFILL_DAYS = 3;
/** Cộng / trừ ngày cho chuỗi 'YYYY-MM-DD' (tính theo UTC, không lệch múi giờ). */
function shiftDay(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
