import { useEffect, useState, type CSSProperties } from 'react';
import { formatVND, type CategoryForecast, type DailyInsight, type InsightsResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { reallocationHref } from '../app/links';
import { navigate } from '../router';
import { Icon } from './Icon';
import { SplitReminderBanner } from './SplitReminderBanner';

/** 'YYYY-MM-DD' → 'dd/MM'. */
export const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * Trợ lý chủ động trên Tổng quan (kỳ hiện tại): một nhận định mỗi ngày kèm một nút hành động, mỗi ngày còn chi được tới
 * hết kỳ, cảnh báo tiêu nhanh đầu kỳ và dự báo từng danh mục. Mọi số do API tính; tải lại khi dashboard đổi.
 * Thẻ phụ: lỗi thì ẩn, không chặn Tổng quan.
 */
/** Nhận định của kỳ hiện tại, tải lại khi Tổng quan đổi. Dùng chung cho bong bóng Ví, thẻ tổng và thẻ dự báo. */
export function useInsights(): InsightsResponse | null {
  const { dash } = useApp();
  const [data, setData] = useState<InsightsResponse | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .insights()
      .then((r) => alive && setData(r))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [dash]);
  return data;
}

/** Nút hành động đi kèm nhận định. */
export function useInsightAction() {
  const { openAdd, openBudget } = useApp();
  return (a: NonNullable<DailyInsight['action']>) => {
    if (a.kind === 'simulate') openAdd();
    else if (a.kind === 'reallocate' && a.category) navigate(reallocationHref(a.category));
    else if (a.kind === 'transactions') navigate('/transactions');
    else openBudget();
  };
}

/**
 * Thẻ dự báo dưới thẻ tổng (QC UX 02/12, U1/U2): nhận định hôm nay đã lên bong bóng Ví, mức mỗi ngày đã lên thẻ tổng,
 * nên thẻ này chỉ giữ nhắc chia tiền, cảnh báo tiêu nhanh và các mục sắp hết. Không có gì để nói thì ẩn.
 */
export function InsightPanel({ data }: { data: InsightsResponse | null }) {
  if (!data || data.perDayLeft === null) return null;
  const { period, pace, forecast } = data;
  const risky = forecast.filter((f) => f.overBy > 0 || f.date90 !== null).slice(0, 3);
  const nearEnd = period.daysLeft <= 7;
  if (!pace && risky.length === 0 && !nearEnd) return <SplitReminderBanner />;

  return (
    <section className="mt-5 px-4" aria-labelledby="insight-h">
      <div className="rise-in rounded-panel bg-white p-4 shadow-panel" style={{ '--i': 1 } as CSSProperties}>
        <h2 id="insight-h" className="text-[15px] font-bold">
          Dự báo cuối tháng
        </h2>
        <SplitReminderBanner />

        {pace && (
          <p role="status" className="num mt-2 rounded-well bg-warning/15 px-3 py-2 text-[13px] font-semibold leading-snug text-warnink">
            {pace.message}
          </p>
        )}

        {risky.length > 0 && (
          <ul className="mt-2.5 space-y-2.5" aria-label="Các mục có thể hết tiền trước cuối tháng">
            {risky.map((f) => (
              <ForecastRow key={f.key} f={f} start={period.start} end={period.end} dayIndex={period.dayIndex} />
            ))}
          </ul>
        )}

        {nearEnd && (
          <button
            onClick={() => navigate('/budget/setup?next=1')}
            className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-well border border-line text-[14px] font-bold text-heading hover:border-primary/40 hover:text-primary"
          >
            Xem gợi ý ngân sách tháng sau <Icon name="chevron-right" size={16} />
          </button>
        )}
      </div>
    </section>
  );
}

export function addDay(d: string): string {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
}

const dayPos = (d: string, start: string, total: number) => Math.min(1, Math.max(0, (Date.parse(d) - Date.parse(start)) / 86_400_000 / total));

/** Một dải nhỏ theo trục ngày của kỳ: phần kỳ đã qua, mốc dự kiến chạm 90% và 100% hạn mức. */
function ForecastRow({ f, start, end, dayIndex }: { f: CategoryForecast; start: string; end: string; dayIndex: number }) {
  const total = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  const used = Math.min(1, dayIndex / total);
  const over = f.overBy > 0;
  const text = f.spent > f.limit
    ? `Đã vượt ${formatVND(f.spent - f.limit)}`
    : over && f.date100
      ? `Dự kiến hết tiền vào ${ddmm(f.date100)}`
      : f.date90
        ? `Dùng tới 90% vào ${ddmm(f.date90)}`
        : 'Đủ tới cuối tháng';
  return (
    <li>
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="font-semibold text-heading">{f.label}</span>
        <span className={`num font-semibold ${over ? 'text-dangerink' : 'text-cautionink'}`}>{text}</span>
      </div>
      <div className="relative mt-1 h-1.5 rounded-full bg-well" aria-hidden>
        <div className="h-full rounded-full bg-body/30" style={{ width: `${used * 100}%` }} />
        {f.date90 && <Tick at={dayPos(f.date90, start, total)} label="90%" />}
        {f.date100 && <Tick at={dayPos(f.date100, start, total)} label="100%" strong />}
      </div>
    </li>
  );
}

function Tick({ at, label, strong = false }: { at: number; label: string; strong?: boolean }) {
  return (
    <span
      title={`Dự kiến chạm ${label}`}
      className={`absolute -top-1 h-3.5 w-0.5 rounded-full ${strong ? 'bg-danger' : 'bg-caution'}`}
      style={{ left: `calc(${at * 100}% - 1px)` }}
    />
  );
}
