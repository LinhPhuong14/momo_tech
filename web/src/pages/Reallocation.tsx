import { useCallback, useEffect, useState } from 'react';
import { formatVND, type CategoryBudgetView, type CategoryKey, type Mood, type ReallocationSuggestResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { suggestionsHref } from '../app/links';
import { HOME_ROUTE } from '../app/routes';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import type { Suggestion } from '../components/Sheets';
import { Vi } from '../components/Vi';
import { clockVN, dateTimeVN } from '../demo/time';
import { navigate, useLocation } from '../router';



/**
 * /reallocation?category=X: US-03 / FLOW 3.2–3.4. Vào từ: thêm chi làm vượt, badge "Xem gợi ý", toast chạm 90%, deep link.
 * Vượt: 2–3 gợi ý → "Áp dụng gợi ý này" / "Bỏ qua tất cả". Chưa vượt: báo còn bao nhiêu, mời xem gợi ý chi tiêu.
 */
export function Reallocation() {
  const { query } = useLocation();
  const category = (query.get('category') ?? '') as CategoryKey;
  // Đổi ?category= thì làm mới cả màn (không giữ trạng thái "đã áp dụng" của danh mục trước)
  return <ReallocationFor key={category} category={category} />;
}

function ReallocationFor({ category: key }: { category: CategoryKey }) {
  const { dash, error: dashError, mood, refresh, toast, flash } = useApp();
  const cat = dash?.categories.find((c) => c.key === key) ?? null;

  const [data, setData] = useState<ReallocationSuggestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [applied, setApplied] = useState<{ s: Suggestion; at: string; id: string | null } | null>(null);
  const [undoing, setUndoing] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.suggest(key));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [key]);
  const found = cat !== null;
  useEffect(() => {
    if (found) void load();
  }, [found, load]);

  async function apply(s: Suggestion) {
    setBusy(s.fromCategory);
    try {
      const r = await api.apply(s.fromCategory, s.toCategory, s.transferAmount);
      await refresh();
      const at = clockVN();
      setApplied({ s, at, id: r.reallocation?.id ?? null });
      toast(`Đã chuyển ${formatVND(s.transferAmount)} hạn mức từ ${s.fromLabel} sang ${s.toLabel} lúc ${at}`, 'ok');
    } catch (e) {
      // Ví dụ 409: nguồn không còn đủ vì vừa đổi ở tab khác → tải lại gợi ý
      toast((e as Error).message, 'warn');
      void load();
    } finally {
      setBusy(null);
    }
  }

  /** Hoàn tác lần vừa chuyển (QC 01/12): trả hạn mức hai bên về như trước, quay lại danh sách gợi ý. */
  async function undo() {
    if (!applied?.id) return;
    setUndoing(true);
    try {
      await api.undoReallocation(applied.id);
      await refresh();
      setApplied(null);
      toast(`Đã hoàn tác, ${applied.s.fromLabel} và ${applied.s.toLabel} về lại số tiền cũ`, 'info');
      void load();
    } catch (e) {
      toast((e as Error).message, 'warn');
    } finally {
      setUndoing(false);
    }
  }

  async function dismiss() {
    setBusy('dismiss');
    try {
      await api.dismiss(key); // FLOW 3.4: không gợi ý lại cho lần vượt này
      await refresh();
      flash('Đã bỏ qua. Ví sẽ không nhắc lại lần vượt này.', 'info');
      navigate(HOME_ROUTE);
    } catch (e) {
      setBusy(null);
      toast((e as Error).message, 'warn');
    }
  }

  const body = () => {
    if (!dash) return <LoadState error={dashError} onRetry={() => void refresh()} what="ngân sách" />;
    if (!cat) return <NotFound />;
    if (applied) return <Applied result={applied} dash={dash.categories} mood={mood?.mood ?? 'calm'} onUndo={applied.id ? () => void undo() : null} undoing={undoing} />;
    if (!data) return <LoadState error={error} onRetry={() => void load()} what="gợi ý" />;
    if (data.excess === 0) return <NotOver cat={cat} mood={mood?.mood ?? 'calm'} />;
    return <Over data={data} label={cat.label} busy={busy} onApply={(s) => void apply(s)} onDismiss={() => void dismiss()} />;
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Bù phần vượt" back={HOME_ROUTE} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{body()}</div>
    </div>
  );
}

// ───────── Đang vượt: gợi ý chuyển từ danh mục khác ─────────

function Over({
  data,
  label,
  busy,
  onApply,
  onDismiss,
}: {
  data: ReallocationSuggestResponse;
  label: string;
  busy: string | null;
  onApply: (s: Suggestion) => void;
  onDismiss: () => void;
}) {
  return (
    <div className="px-4 pb-8 pt-4">
      <div className="flex items-center gap-3 rounded-panel bg-danger/10 p-4">
        <Vi mood="stressed" size={64} labelled={false} />
        <div className="min-w-0">
          <p className="text-[17px] font-bold leading-snug text-heading">
            {label} vượt ngân sách <span className="num text-danger">{formatVND(data.excess)}</span>
          </p>
          <p className="mt-0.5 text-[13px] text-body">Ví lấy bớt hạn mức từ mục còn dư để bù, ưu tiên các mục bạn chọn làm dự phòng.</p>
        </div>
      </div>

      {data.noSource ? (
        <div className="mt-4 rounded-panel bg-white p-4 shadow-panel">
          <p className="text-[16px] font-bold">Các mục khác cũng không còn dư</p>
          <p className="mt-1 text-[14px] text-body">Không mục nào còn dư để lấy sang. Nếu cần, bạn tăng tổng ngân sách kỳ lương này ở Cài đặt.</p>
          <button
            onClick={() => navigate('/budget/setup')}
            className="press mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
          >
            Điều chỉnh tổng ngân sách tháng này
          </button>
        </div>
      ) : (
        <>
          <h2 className="mt-5 px-1 text-[15px] font-bold">Chọn chỗ lấy hạn mức để bù:</h2>
          <ul className="mt-2 space-y-3">
            {data.suggestions.map((s, i) => (
              <li key={s.fromCategory} className={`rounded-panel border bg-white p-4 shadow-panel ${i === 0 ? 'border-primary/40' : 'border-line'}`}>
                <div className="flex items-start justify-between gap-3">
                  <p className="flex items-center gap-1.5 text-[16px] font-bold text-heading">
                    {s.fromLabel} <Icon name="arrow-right" size={16} className="text-body" /> {s.toLabel}
                  </p>
                  <p className="num shrink-0 text-[16px] font-extrabold text-primary">{formatVND(s.transferAmount)}</p>
                </div>
                <p className="mt-1.5 text-[13.5px] leading-snug text-body">{s.explanation}</p>
                {s.transferAmount < data.excess && (
                  <p className="mt-1 text-[13px] font-semibold text-cautionink">Chỉ bù được một phần, còn vượt {formatVND(data.excess - s.transferAmount)}.</p>
                )}
                <button
                  onClick={() => onApply(s)}
                  disabled={busy !== null}
                  className={`mt-3 min-h-[44px] w-full rounded-well text-[15px] font-bold transition-colors disabled:opacity-60 ${
                    i === 0 ? 'bg-primary text-white shadow-cta hover:bg-accent' : 'bg-white text-primary ring-1 ring-primary/30 hover:bg-blush'
                  }`}
                >
                  {busy === s.fromCategory ? 'Đang áp dụng…' : 'Áp dụng gợi ý này'}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {!data.noSource && (
        <button
          onClick={onDismiss}
          disabled={busy !== null}
          className="mt-4 min-h-[44px] w-full rounded-well border border-line bg-white text-[15px] font-bold text-body hover:text-heading disabled:opacity-60"
        >
          {busy === 'dismiss' ? 'Đang bỏ qua…' : 'Bỏ qua tất cả'}
        </button>
      )}
      {data.lastAppliedAt && <p className="num mt-3 text-center text-[12.5px] text-body">Lần bù gần nhất: {dateTimeVN(data.lastAppliedAt)}</p>}
    </div>
  );
}

// ───────── Vừa áp dụng ─────────

function Applied({
  result,
  dash,
  mood,
  onUndo,
  undoing,
}: {
  result: { s: Suggestion; at: string };
  dash: CategoryBudgetView[];
  mood: Mood;
  onUndo: (() => void) | null;
  undoing: boolean;
}) {
  const { s } = result;
  const to = dash.find((c) => c.key === s.toCategory);
  const from = dash.find((c) => c.key === s.fromCategory);
  const left = to?.remaining ?? 0;
  return (
    <div className="flex flex-1 flex-col px-4 pb-8 pt-6">
      <div className="flex flex-col items-center text-center">
        <Vi mood={mood} size={96} />
        <p className="mt-3 text-[20px] font-bold tracking-[-0.02em]">Đã bù phần vượt</p>
        <p className="num mt-1 text-[14px] text-body">
          Chuyển {formatVND(s.transferAmount)} từ {s.fromLabel} sang {s.toLabel} lúc {result.at}
        </p>
      </div>
      <ul className="mt-5 divide-y divide-line rounded-panel bg-white px-4 shadow-panel">
        {[to, from].map(
          (c) =>
            c &&
            c.limit !== null && (
              <li key={c.key} className="num flex items-baseline justify-between gap-2 py-3 text-[14px]">
                <span className="font-semibold text-heading">{c.label}</span>
                <span className="text-body">
                  Mức mới <span className="font-bold text-heading">{formatVND(c.limit)}</span> · còn {formatVND(Math.max(0, c.remaining ?? 0))}
                </span>
              </li>
            ),
        )}
      </ul>
      <div className="mt-6 space-y-2">
        {left > 0 ? (
          <button
            onClick={() => navigate(suggestionsHref(s.toCategory, left))}
            className="press inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
          >
            Khám phá với ngân sách mới <Icon name="arrow-right" size={18} />
          </button>
        ) : (
          <p className="rounded-well bg-well px-4 py-3 text-[13.5px] leading-snug text-body">
            {s.toLabel} giờ vừa đủ ngân sách tháng này. Chi thêm sẽ vượt lại, nên Ví tạm chưa gợi ý chỗ chi.
          </p>
        )}
        <button
          onClick={() => navigate(HOME_ROUTE)}
          className={`min-h-[48px] w-full rounded-well text-[16px] font-bold ${
            left > 0 ? 'border border-line bg-white text-heading hover:border-primary/40 hover:text-primary' : 'bg-primary text-white shadow-cta hover:bg-accent'
          }`}
        >
          Về Tổng quan
        </button>
        {onUndo && (
          <button
            onClick={onUndo}
            disabled={undoing}
            className="press inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-well text-[15px] font-semibold text-primary hover:bg-blush disabled:opacity-50"
          >
            <Icon name="refresh" size={16} /> {undoing ? 'Đang hoàn tác...' : 'Hoàn tác lần chuyển này'}
          </button>
        )}
      </div>
    </div>
  );
}

// ───────── Chưa vượt (vào từ toast 90% hoặc link) ─────────

function NotOver({ cat, mood }: { cat: CategoryBudgetView; mood: Mood }) {
  const left = cat.remaining ?? 0;
  const near = cat.status === 'danger';
  return (
    <div className="flex flex-1 flex-col px-4 pb-8 pt-6">
      <div className="flex flex-col items-center text-center">
        <Vi mood={near ? 'worried' : mood} size={96} />
        {cat.limit === null ? (
          <p className="mt-3 text-[18px] font-bold">Chưa đặt ngân sách cho {cat.label}</p>
        ) : (
          <p className="num mt-3 text-[18px] font-bold">
            Ngân sách {cat.label} còn lại {formatVND(left)}
          </p>
        )}
        <p className="mt-1 max-w-[34ch] text-[14px] leading-snug text-body">
          {cat.limit === null
            ? 'Đặt hạn mức để Ví báo trước khi bạn sắp chi quá tay.'
            : near
              ? 'Chưa vượt nên chưa cần chuyển ngân sách. Nếu vượt, Ví sẽ gợi ý lấy bớt từ mục khác ngay.'
              : 'Danh mục này vẫn ổn, chưa cần bù.'}
        </p>
      </div>
      <div className="mt-6 space-y-2">
        {cat.limit === null ? (
          <button
            onClick={() => navigate('/budget/setup')}
            className="press min-h-[48px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
          >
            Thiết lập ngân sách
          </button>
        ) : (
          left > 0 && (
            <button
              onClick={() => navigate(suggestionsHref(cat.key, left))}
              className="press num inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
            >
              Xem gợi ý chi tiêu với {formatVND(left)} <Icon name="arrow-right" size={18} />
            </button>
          )
        )}
        <button
          onClick={() => navigate(HOME_ROUTE)}
          className="min-h-[48px] w-full rounded-well border border-line bg-white text-[16px] font-bold text-heading hover:border-primary/40 hover:text-primary"
        >
          Về Tổng quan
        </button>
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
      <Vi mood="worried" size={96} />
      <p className="mt-4 text-[17px] font-bold">Không tìm thấy danh mục này</p>
      <p className="mt-1 text-[14px] text-body">Link có thể đã cũ. Mở lại từ Tổng quan nhé.</p>
      <button
        onClick={() => navigate(HOME_ROUTE)}
        className="press mt-6 min-h-[44px] rounded-well bg-primary px-5 text-[15px] font-bold text-white hover:bg-accent"
      >
        Về Tổng quan
      </button>
    </div>
  );
}
