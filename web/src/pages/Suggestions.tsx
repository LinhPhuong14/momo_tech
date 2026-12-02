import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatShortVND, formatVND, type CategoryBudgetView, type CategoryKey, type SuggestionsResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { reallocationHref, suggestionsHref } from '../app/links';
import { HOME_ROUTE } from '../app/routes';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { PlatformLinks, RecGrid } from '../components/RecGrid';
import { VoucherList } from '../components/VoucherCard';
import { Vi } from '../components/Vi';
import { Link, navigate, useLocation } from '../router';

/** Mục chi có gợi ý: Ăn uống, Mua sắm có danh sách tuyển; Giải trí, Di chuyển có link nền tảng (api/src/services/platformLinks.ts). */
export const SUGGEST_KEYS: readonly CategoryKey[] = ['food', 'shopping', 'entertainment', 'transport'];

const parseBudget = (raw: string | null): number | null => (raw && /^\d{1,10}$/.test(raw) ? Number(raw) : null);

/**
 * /suggestions?category=X&budget=Y: US-04 / FLOW 4.1–4.4. Vào từ tab Gợi ý, nút "Khám phá" trên Tổng quan,
 * hoặc màn tái phân bổ. Thiếu tham số: chọn Ăn uống (hoặc mục chi còn dư nhiều nhất), ngân sách = phần còn lại tháng này.
 */
export function Suggestions() {
  const { dash, error, refresh } = useApp();
  const { query } = useLocation();
  if (!dash) {
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Gợi ý chi tiêu" large />
        <LoadState error={error} onRetry={() => void refresh()} what="ngân sách" />
      </div>
    );
  }

  const options = dash.categories.filter((c) => SUGGEST_KEYS.includes(c.key) && c.limit !== null);
  const fallback =
    options.find((c) => c.key === 'food' && (c.remaining ?? 0) > 0) ?? [...options].sort((a, b) => (b.remaining ?? 0) - (a.remaining ?? 0))[0];
  const key = (query.get('category') as CategoryKey | null) ?? fallback?.key ?? 'food';
  const cat = dash.categories.find((c) => c.key === key) ?? null;
  const asked = parseBudget(query.get('budget'));
  const budget = asked ?? Math.max(0, cat?.remaining ?? 0);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={`Gợi ý cho ${cat?.label ?? 'chi tiêu'}`} large />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3">
        {options.length > 1 && <CategoryChips options={options} active={key} />}
        {cat?.limit === null && asked === null ? (
          <NoBudget label={cat.label} />
        ) : key === 'food' && asked === null ? (
          <FoodSuggestions label={cat?.label ?? 'Ăn uống'} remaining={budget} daysLeft={dash.period?.daysLeft ?? null} />
        ) : (
          <SuggestionsFor key={`${key}|${budget}`} category={key} label={cat?.label ?? key} budget={budget} />
        )}
        <Link href="/chat" className="mt-6 inline-flex min-h-[44px] items-center gap-1.5 text-[15px] font-bold text-primary hover:text-accent">
          <Icon name="chat" size={18} /> Hỏi thêm về ngân sách
        </Link>
      </div>
    </div>
  );
}

function CategoryChips({ options, active }: { options: CategoryBudgetView[]; active: CategoryKey }) {
  return (
    <div className="scroll-fade-x no-scrollbar -mx-4 mb-3 flex gap-2 overflow-x-auto px-4" role="group" aria-label="Chọn mục chi">
      {options.map((c) => {
        const on = c.key === active;
        return (
          <button
            key={c.key}
            onClick={() => navigate(suggestionsHref(c.key, Math.max(0, c.remaining ?? 0)), { replace: true })}
            aria-pressed={on}
            className={`num inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[14px] font-semibold ${
              on ? 'border-primary bg-primary text-white' : 'border-line bg-white text-heading hover:border-primary/40'
            }`}
          >
            <Icon name={c.icon} size={16} />
            {c.label}
            <span className={on ? 'text-white/80' : 'text-body'}>· {formatShortVND(Math.max(0, c.remaining ?? 0))}</span>
          </button>
        );
      })}
    </div>
  );
}

function SuggestionsFor({ category, label, budget, head: headText }: { category: CategoryKey; label: string; budget: number; head?: ReactNode }) {
  const [data, setData] = useState<SuggestionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.suggestions(category, budget));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [category, budget]);
  useEffect(() => {
    void load();
  }, [load]);

  const head = headText ?? (
    <p className="num flex items-baseline justify-between gap-2 rounded-well border border-line bg-white px-4 py-3 text-[14px] font-semibold text-body shadow-panel">
      Ngân sách còn lại: <span className="text-[20px] font-extrabold tracking-[-0.02em] text-heading">{formatVND(budget)}</span>
    </p>
  );
  if (!data) return <>{head}<LoadState error={error} onRetry={() => void load()} what="gợi ý" /></>;

  // FLOW 4.4: ngân sách quá ít
  if (data.reason === 'budget_too_low') {
    return (
      <>
        {head}
        <div className="mt-4 flex flex-col items-center rounded-panel bg-white p-5 text-center shadow-panel">
          <Vi mood="worried" size={80} />
          <p className="mt-3 text-[16px] font-bold">Ngân sách {label} còn lại quá ít để gợi ý.</p>
          <p className="mt-1 text-[14px] text-body">Thử chuyển bớt từ mục chi khác?</p>
          <div className="mt-4 w-full space-y-2">
            <button
              onClick={() => navigate(reallocationHref(category))}
              className="press min-h-[48px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
            >
              Xem gợi ý bù phần vượt
            </button>
            <button
              onClick={() => navigate(HOME_ROUTE)}
              className="min-h-[48px] w-full rounded-well border border-line bg-white text-[16px] font-bold text-heading hover:border-primary/40 hover:text-primary"
            >
              Về Tổng quan
            </button>
          </div>
        </div>
      </>
    );
  }

  if (data.cards.length > 0) {
    return (
      <>
        {head}
        {!headText && (
          <p className="mb-3 mt-3 text-[15px] font-semibold text-heading">
            Với {formatVND(budget)} cho {label}, đây là một số gợi ý phù hợp:
          </p>
        )}
        {headText && <div className="h-3" />}
        <RecGrid cards={data.cards} />
        <VoucherList vouchers={data.vouchers ?? []} />
        {/* Dữ liệu tuyển là mẫu (recommendations.json, verified:false): ghi rõ nhãn theo DESIGN.md */}
        <p className="mt-4 rounded-well bg-well px-3 py-2.5 text-[12.5px] leading-snug text-body">
          Danh sách mẫu để minh họa, quán và sản phẩm chưa lấy từ các ứng dụng thật. Giá chỉ mang tính tham khảo, có thể thay đổi trên ứng dụng bên thứ ba.
        </p>
      </>
    );
  }

  return (
    <>
      {head}
      <div className="mt-4 rounded-panel bg-white p-4 shadow-panel">
        <p className="text-[15px] font-bold">
          {data.reason === 'no_match'
            ? 'Chưa có gợi ý phù hợp ngân sách này. Thử với ngân sách khác.'
            : data.platformLinks.length > 0
              ? `Chưa có danh sách gợi ý riêng cho ${label}.`
              : (data.message ?? `Chưa có danh sách gợi ý riêng cho ${label}.`)}
        </p>
        {data.platformLinks.length > 0 && (
          <p className="mt-1 text-[14px] text-body">{data.message ? `${data.message} ` : ''}Mở thẳng ứng dụng để tìm trong {formatVND(budget)}:</p>
        )}
      </div>
      {data.platformLinks.length > 0 && (
        <div className="mt-3">
          <PlatformLinks links={data.platformLinks} />
        </div>
      )}
      <VoucherList vouchers={data.vouchers ?? []} />
    </>
  );
}

/**
 * Ăn uống: gợi ý theo mức một bữa thay vì cả phần còn lại (QC UX 02/12, U5: còn 240.000đ cho 13 ngày mà gợi ý pizza
 * 240.000đ). Mức một bữa lấy từ meal_cap của API, cùng cách tính với câu trả lời trong chat; người dùng chọn được mức khác.
 */
function FoodSuggestions({ label, remaining, daysLeft }: { label: string; remaining: number; daysLeft: number | null }) {
  const [cap, setCap] = useState<number | null | undefined>(undefined);
  const [pick, setPick] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    api.suggestions('food', remaining).then(
      (r) => alive && setCap(r.meal_cap ?? null),
      () => alive && setCap(null),
    );
    return () => {
      alive = false;
    };
  }, [remaining]);
  if (cap === undefined) return <LoadState error={null} onRetry={() => undefined} what="gợi ý" />;
  // Bỏ mức cố định quá sát mức một bữa (vd 50.000đ cạnh 51.000đ)
  const levels = [...(cap ? [cap] : []), ...[30_000, 50_000, 100_000].filter((v) => !cap || Math.abs(v - cap) >= 10_000)].filter((v) => v <= remaining).sort((a, b) => a - b);
  const budget = pick ?? cap ?? remaining;
  const head = (
    <div className="rounded-panel bg-white p-4 shadow-panel">
      <p className="num text-[15px] font-semibold leading-snug text-heading">
        {label} còn <span className="font-extrabold">{formatVND(remaining)}</span>
        {daysLeft ? ` cho ${daysLeft} ngày` : ''}.{' '}
        {budget < remaining ? `Đây là món dưới ${formatVND(budget)} cho một bữa:` : 'Đây là gợi ý vừa phần còn lại:'}
      </p>
      {levels.length > 1 && (
        <div role="radiogroup" aria-label="Mức cho một bữa" className="mt-3 flex flex-wrap gap-2">
          {levels.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={budget === v}
              onClick={() => setPick(v)}
              className={`num min-h-[44px] rounded-full px-3.5 text-[14px] font-semibold transition-colors ${budget === v ? 'bg-primary text-white' : 'bg-well text-heading hover:bg-blush hover:text-primary'}`}
            >
              {v === cap ? `Một bữa ${formatVND(v)}` : formatVND(v)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
  return <SuggestionsFor key={budget} category="food" label={label} budget={budget} head={head} />;
}

function NoBudget({ label }: { label: string }) {
  const { openBudget } = useApp();
  return (
    <div className="mt-2 flex flex-col items-center rounded-panel bg-white p-5 text-center shadow-panel">
      <Vi mood="calm" size={80} />
      <p className="mt-3 text-[16px] font-bold">Chưa đặt ngân sách cho {label}</p>
      <p className="mt-1 text-[14px] text-body">Đặt ngân sách để Ví gợi ý chỗ chi vừa túi tiền.</p>
      <button
        onClick={openBudget}
        className="press mt-4 min-h-[48px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
      >
        Thiết lập ngân sách
      </button>
    </div>
  );
}
