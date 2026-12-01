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
export function InsightPanel() {
  const { dash, openAdd } = useApp();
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

  if (!data || data.perDayLeft === null) return null;
  const { period, insight, pace, forecast } = data;
  const act = (a: NonNullable<DailyInsight['action']>) => {
    if (a.kind === 'simulate') openAdd();
    else if (a.kind === 'reallocate' && a.category) navigate(reallocationHref(a.category));
    else if (a.kind === 'transactions') navigate('/transactions');
    else navigate('/budget/setup');
  };
  const risky = forecast.filter((f) => f.overBy > 0 || f.date90 !== null).slice(0, 3);
  const nearEnd = period.daysLeft <= 7;

  return (
    <section className="mt-5 px-4" aria-labelledby="insight-h">
      <div className="rise-in rounded-panel bg-white p-4 shadow-panel" style={{ '--i': 1 } as CSSProperties}>
        <h2 id="insight-h" className="sr-only">
          Nhận định hôm nay
        </h2>
        {insight && (
          <div className="flex gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-mintsoft text-mintink" aria-hidden>
              <Icon name="star" size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] font-semibold text-body">Ví để ý thấy</p>
              <p className="num mt-0.5 text-[15px] font-bold leading-snug text-heading">{insight.text}</p>
              {insight.action && (
                <button
                  onClick={() => act(insight.action!)}
                  className="press mt-2 inline-flex min-h-[36px] items-center gap-1 rounded-full bg-blush px-3 text-[13.5px] font-bold text-primary hover:bg-primary hover:text-white"
                >
                  {insight.action.label} <Icon name="arrow-right" size={14} />
                </button>
              )}
            </div>
          </div>
        )}

        <SplitReminderBanner />

        {pace && (
          <p role="status" className="num mt-3 rounded-well bg-warning/15 px-3 py-2 text-[13px] font-semibold leading-snug text-warnink">
            {pace.message}
          </p>
        )}

        <div className={`${insight ? 'mt-3 border-t border-line pt-3' : ''} flex items-baseline justify-between gap-2`}>
          <p className="text-[13px] font-semibold text-body">
            {period.daysLeft <= 1 ? 'Hôm nay còn chi được' : 'Mỗi ngày còn chi được'}
            <span className="block text-[11.5px] font-normal">
              {period.daysLeft <= 1
                ? `Ngày cuối ${period.payday === 1 ? 'tháng' : 'kỳ lương'}, kỳ mới bắt đầu ${ddmm(addDay(period.end))}`
                : `${period.daysLeft} ngày tới ${period.payday === 1 ? 'hết tháng' : `kỳ lương ${ddmm(addDay(period.end))}`}`}
            </span>
          </p>
          <p className="num text-[20px] font-extrabold tracking-[-0.02em] text-heading">{formatVND(data.perDayLeft)}</p>
        </div>

        {risky.length > 0 && (
          <ul className="mt-3 space-y-2.5" aria-label="Dự báo cuối kỳ">
            {risky.map((f) => (
              <ForecastRow key={f.key} f={f} start={period.start} end={period.end} dayIndex={period.dayIndex} />
            ))}
          </ul>
        )}

        <button
          onClick={() => navigate('/simulate')}
          className="press mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-well bg-blush text-[14px] font-bold text-primary hover:bg-primary hover:text-white"
        >
          <Icon name="trend" size={16} duo={false} /> Mô phỏng tới cuối kỳ theo nhịp chi
        </button>

        {nearEnd && (
          <button
            onClick={() => navigate('/budget/setup?next=1')}
            className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-well border border-line text-[14px] font-bold text-heading hover:border-primary/40 hover:text-primary"
          >
            Xem đề xuất ngân sách kỳ sau <Icon name="chevron-right" size={16} />
          </button>
        )}
      </div>
    </section>
  );
}

function addDay(d: string): string {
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
      ? `Dự kiến vượt ${formatVND(Math.round(f.overBy / 1000) * 1000)} vào ${ddmm(f.date100)}`
      : f.date90
        ? `Chạm 90% vào ${ddmm(f.date90)}`
        : 'Đủ tới cuối kỳ';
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
