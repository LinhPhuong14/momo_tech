import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { formatVND, type CategoryKey, type SpendSimDay, type SpendSimResponse } from '@app/shared';
import { api } from '../api';
import { Icon } from '../components/Icon';
import { ddmm } from '../components/InsightPanel';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';

/**
 * /simulate: mô phỏng chi tiêu tới cuối kỳ theo nhịp tiêu dùng của chính người dùng (cuối tuần, sau lương, hoá đơn
 * định kỳ), không chia đều theo ngày. Mọi số do API tính (POST /api/simulate/period); màn này chỉ vẽ.
 */

const WD_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const isWeekend = (wd: number) => wd === 0 || wd === 6;
const pct = (p: number) => `${Math.round(p * 100)}%`;
/** Rút gọn tiền cho nhãn trục: 1,2tr / 350k. */
function short(v: number): string {
  if (v >= 1_000_000) return `${(Math.round(v / 100_000) / 10).toString().replace('.', ',')}tr`;
  if (v >= 1000) return `${Math.round(v / 1000)}k`;
  return String(v);
}

export function Simulate() {
  const [data, setData] = useState<SpendSimResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<{ amount: string; category: CategoryKey | ''; date: string }>({ amount: '', category: '', date: '' });
  const [target, setTarget] = useState<'current' | 'next'>('current');

  const run = useCallback(async (planned: { amount: number; category: CategoryKey; date: string } | null, t: 'current' | 'next') => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.simulatePeriod(planned, t);
      // Kỳ này chỉ còn 1–2 ngày: mô phỏng kỳ tới thì mới có ý nghĩa.
      if (t === 'current' && !planned && r.period.daysLeft <= 2) {
        setTarget('next');
        setData(await api.simulatePeriod(null, 'next'));
      } else setData(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void run(null, 'current');
  }, [run]);

  const switchTo = (t: 'current' | 'next') => {
    if (t === target) return;
    setTarget(t);
    setPlan({ amount: '', category: '', date: '' });
    void (async () => {
      setBusy(true);
      try {
        setData(await api.simulatePeriod(null, t));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    })();
  };

  if (!data) return (
    <div className="flex h-full flex-col">
      <PageHeader title="Mô phỏng tới cuối kỳ" back="/dashboard" />
      <LoadState error={error} onRetry={() => void run(null, 'current')} what="mô phỏng" />
    </div>
  );

  const future = data.days.filter((d) => d.actual === null);
  const amount = Number(plan.amount.replace(/\D/g, ''));
  const canPlan = amount > 0 && plan.category !== '' && plan.date !== '';
  const over = data.overProb !== null && data.overProb >= 0.5;
  const tone = data.overProb === null ? 'text-heading' : data.overProb >= 0.5 ? 'text-dangerink' : data.overProb >= 0.2 ? 'text-cautionink' : 'text-successink';

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Mô phỏng tới cuối kỳ" back="/dashboard" />
      <div className={`min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4 transition-opacity ${busy ? 'opacity-60' : ''}`} aria-busy={busy}>
        <div role="radiogroup" aria-label="Kỳ mô phỏng" className="grid grid-cols-2 gap-1 rounded-well bg-well p-1">
          {(['current', 'next'] as const).map((t) => (
            <button
              key={t}
              role="radio"
              aria-checked={target === t}
              onClick={() => switchTo(t)}
              className={`min-h-[38px] rounded-[9px] text-[14px] font-bold transition-colors ${target === t ? 'bg-white text-primary shadow-panel' : 'text-body hover:text-heading'}`}
            >
              {t === 'current' ? 'Phần còn lại kỳ này' : 'Trọn kỳ tới'}
            </button>
          ))}
        </div>

        {/* Kết luận */}
        <section className="rise-in rounded-panel border border-line bg-white p-4 shadow-panel" style={{ '--i': 0 } as CSSProperties} aria-labelledby="sim-h">
          <h2 id="sim-h" className="text-[12.5px] font-semibold text-body">
            Kỳ {ddmm(data.period.start)} – {ddmm(data.period.end)} · {data.target === 'next' ? `${data.period.daysLeft} ngày, chưa chi gì` : `còn ${data.period.daysLeft} ngày`}
          </h2>
          <div className="mt-2 flex items-end justify-between gap-3">
            <div>
              <p className="text-[12.5px] text-body">Dự kiến chi linh hoạt</p>
              <p className="num text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-heading">{formatVND(data.projected)}</p>
              <p className="num text-[12.5px] text-body">
                khoảng {formatVND(data.low)} – {formatVND(data.high)}
                {data.flexibleBudget !== null && <> · ngân sách {formatVND(data.flexibleBudget)}</>}
              </p>
            </div>
            {data.overProb !== null && (
              <div className="shrink-0 text-right">
                <p className="text-[12.5px] text-body">Khả năng vượt</p>
                <p className={`num text-[26px] font-extrabold leading-tight ${tone}`}>{pct(data.overProb)}</p>
                {over && data.overDate && <p className="num text-[12.5px] text-body">chạm hạn mức ~{ddmm(data.overDate)}</p>}
              </div>
            )}
          </div>
          <CumulativeChart days={data.days} budget={data.flexibleBudget} today={data.period.today} />
          <p className="num mt-2 text-[13.5px] leading-snug text-heading">{data.summary}</p>
        </section>

        {/* Nên chi mỗi ngày, theo nhịp */}
        {future.length > 0 && data.flexibleBudget !== null && (
          <section className="rise-in rounded-panel border border-line bg-white p-4 shadow-panel" style={{ '--i': 1 } as CSSProperties} aria-labelledby="allow-h">
            <h2 id="allow-h" className="text-[15px] font-bold text-heading">
              Nên chi mỗi ngày để vừa ngân sách
            </h2>
            <p className="mt-0.5 text-[12.5px] text-body">Chia phần còn lại theo nhịp chi của bạn: ngày hay chi nhiều được nhiều hơn, không chia đều.</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {data.target === 'next' ? <Chip label="Ngày đầu kỳ" value={future[0]?.allowance ?? null} strong /> : <Chip label="Hôm nay" value={data.allowance.today} strong />}
              <Chip label="TB ngày thường" value={data.allowance.weekday} />
              <Chip label="TB cuối tuần" value={data.allowance.weekend} />
            </div>
            <DailyBars days={future} />
          </section>
        )}

        {/* Nhịp chi */}
        <section className="rise-in rounded-panel border border-line bg-white p-4 shadow-panel" style={{ '--i': 2 } as CSSProperties} aria-labelledby="rhythm-h">
          <h2 id="rhythm-h" className="text-[15px] font-bold text-heading">
            Nhịp chi của bạn
          </h2>
          <p className="mt-0.5 text-[12.5px] text-body">
            {data.source === 'history' ? `Học từ ${data.historyDays} ngày có chi tiêu gần đây.` : 'Lịch sử còn ít, Ví tạm dùng nhịp chi phổ biến.'}
          </p>
          <WeekdayBars avg={data.patterns.weekdayAvg} peak={data.patterns.peakWeekday} />
          {data.highlights.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {data.highlights.map((h) => (
                <li key={h} className="num flex gap-2 text-[13.5px] leading-snug text-heading">
                  <Icon name="star" size={16} className="mt-0.5 text-primary" duo={false} />
                  <span>{h}</span>
                </li>
              ))}
            </ul>
          )}
          {data.patterns.recurring.length > 0 && (
            <div className="mt-3 rounded-well bg-well p-3">
              <p className="text-[12.5px] font-semibold text-body">Khoản định kỳ còn lại trong kỳ</p>
              <ul className="mt-1 space-y-1">
                {data.patterns.recurring.map((b) => (
                  <li key={`${b.label}${b.date}`} className="num flex justify-between text-[13.5px] text-heading">
                    <span>
                      {ddmm(b.date)} · {b.label}
                    </span>
                    <span className="font-semibold">{formatVND(b.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Danh mục */}
        {data.categories.length > 0 && (
          <section className="rise-in rounded-panel border border-line bg-white p-4 shadow-panel" style={{ '--i': 3 } as CSSProperties} aria-labelledby="cat-h">
            <h2 id="cat-h" className="text-[15px] font-bold text-heading">
              Từng danh mục tới cuối kỳ
            </h2>
            <ul className="mt-2 divide-y divide-line">
              {data.categories.map((c) => (
                <li key={c.key} className="flex items-center gap-3 py-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-well bg-blush text-primary">
                    <Icon name={c.icon} size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] font-semibold text-heading">{c.label}</span>
                    <span className="num block text-[12.5px] text-body">
                      {formatVND(c.projected)}
                      {c.limit !== null && <> / {formatVND(c.limit)}</>} · khoảng {short(c.low)}–{short(c.high)}
                    </span>
                  </span>
                  {c.overProb !== null && (
                    <span
                      className={`num shrink-0 rounded-full px-2 py-0.5 text-[12px] font-bold ${
                        c.overProb >= 0.5 ? 'bg-danger/10 text-dangerink' : c.overProb >= 0.2 ? 'bg-caution/10 text-cautionink' : 'bg-success/10 text-successink'
                      }`}
                    >
                      {c.overProb >= 0.5 ? `vượt ${pct(c.overProb)}` : c.overProb >= 0.2 ? `có thể vượt ${pct(c.overProb)}` : 'ổn'}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Thử một khoản sắp chi */}
        <section className="rise-in rounded-panel border border-line bg-white p-4 shadow-panel" style={{ '--i': 4 } as CSSProperties} aria-labelledby="plan-h">
          <h2 id="plan-h" className="text-[15px] font-bold text-heading">
            Thử một khoản sắp chi
          </h2>
          <p className="mt-0.5 text-[12.5px] text-body">Mô phỏng lại cả kỳ với khoản này vào đúng ngày bạn định chi. Không ghi gì vào sổ.</p>
          {data.planned && (
            <p className="num mt-2 flex items-center justify-between gap-2 rounded-well bg-blush px-3 py-2 text-[13.5px] font-semibold text-primary">
              Đang tính kèm {formatVND(data.planned.amount)} {data.planned.label} ngày {ddmm(data.planned.date)}
              <button
                onClick={() => {
                  setPlan({ amount: '', category: '', date: '' });
                  void run(null, target);
                }}
                className="shrink-0 rounded-full px-2 py-1 text-[12.5px] hover:bg-white"
              >
                Bỏ
              </button>
            </p>
          )}
          <form
            className="mt-3 grid grid-cols-2 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (canPlan) void run({ amount, category: plan.category as CategoryKey, date: plan.date }, target);
            }}
          >
            <label className="col-span-2 block">
              <span className="text-[12.5px] font-semibold text-body">Số tiền</span>
              <input
                inputMode="numeric"
                value={plan.amount ? Number(plan.amount.replace(/\D/g, '')).toLocaleString('vi-VN') : ''}
                onChange={(e) => setPlan((p) => ({ ...p, amount: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                placeholder="Ví dụ 1.500.000"
                className="num mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-3 text-[15px] text-heading focus:border-primary focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-[12.5px] font-semibold text-body">Danh mục</span>
              <select
                value={plan.category}
                onChange={(e) => setPlan((p) => ({ ...p, category: e.target.value as CategoryKey }))}
                className="mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-2 text-[14.5px] text-heading focus:border-primary focus:outline-none"
              >
                <option value="">Chọn…</option>
                {data.categories.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[12.5px] font-semibold text-body">Ngày chi</span>
              <select
                value={plan.date}
                onChange={(e) => setPlan((p) => ({ ...p, date: e.target.value }))}
                className="num mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-2 text-[14.5px] text-heading focus:border-primary focus:outline-none"
              >
                <option value="">Chọn…</option>
                {future.map((d) => (
                  <option key={d.date} value={d.date}>
                    {WD_SHORT[d.weekday]} {ddmm(d.date)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={!canPlan || busy}
              className="press col-span-2 mt-1 inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-40 disabled:shadow-none"
            >
              <Icon name="trend" size={18} duo={false} /> {busy ? 'Đang mô phỏng…' : 'Mô phỏng với khoản này'}
            </button>
          </form>
          {error && <p className="mt-2 text-[13px] font-semibold text-dangerink">{error}</p>}
        </section>

        <p className="px-1 text-[12px] leading-relaxed text-body">
          Ví chạy {data.runs} lần mô phỏng: mỗi ngày tới lấy ngẫu nhiên một ngày cùng thứ (và cùng giai đoạn sau lương) trong lịch sử của bạn, nên
          con số là khoảng dự đoán, không phải lời hứa. Hoá đơn định kỳ tính riêng, không cộng vào chi linh hoạt.
        </p>
      </div>
    </div>
  );
}

function Chip({ label, value, strong = false }: { label: string; value: number | null; strong?: boolean }) {
  return (
    <div className={`rounded-well px-2.5 py-2 ${strong ? 'bg-blush' : 'bg-well'}`}>
      <p className={`text-[12px] font-semibold ${strong ? 'text-primary' : 'text-body'}`}>{label}</p>
      <p className="num text-[15.5px] font-extrabold text-heading">{value === null ? '–' : formatVND(value)}</p>
    </div>
  );
}

/** Cộng dồn chi linh hoạt: đã qua (nét liền), trung vị tương lai (nét đứt) trong dải 10–90%, đường ngân sách. */
function CumulativeChart({ days, budget, today }: { days: SpendSimDay[]; budget: number | null; today: string }) {
  const W = 320;
  const H = 150;
  const P = { l: 4, r: 40, t: 10, b: 18 };
  const max = Math.max(budget ?? 0, ...days.map((d) => d.cumHigh)) * 1.06 || 1;
  const x = (i: number) => P.l + (i / Math.max(1, days.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const ti = days.findIndex((d) => d.date === today);
  const line = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('');
  // Mô phỏng kỳ tới: không có ngày đã qua, phần dự đoán bắt đầu từ 0 ở ngày đầu kỳ.
  const fi = Math.max(ti, 0);
  const past = ti >= 0 ? days.slice(0, ti + 1).map((d, i) => [x(i), y(d.cumExpected)] as [number, number]) : [];
  const origin: [number, number][] = ti < 0 ? [[x(0), y(0)]] : [];
  const fut = [...origin, ...days.slice(fi).map((d, k) => [x(fi + k), y(d.cumExpected)] as [number, number])];
  const band =
    line([...origin, ...days.slice(fi).map((d, k) => [x(fi + k), y(d.cumHigh)] as [number, number])]) +
    [...origin, ...days.slice(fi).map((d, k) => [x(fi + k), y(d.cumLow)] as [number, number])]
      .reverse()
      .map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`)
      .join('') +
    'Z';
  const planned = days.findIndex((d) => d.planned > 0);
  const last = days.at(-1)!;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 w-full" role="img" aria-label={`Biểu đồ chi cộng dồn: dự kiến cuối kỳ ${formatVND(last.cumExpected)}${budget ? `, ngân sách ${formatVND(budget)}` : ''}`}>
      {fi < days.length - 1 && <path d={band} fill="#A50064" fillOpacity={0.1} />}
      {budget !== null && (
        <g>
          <line x1={P.l} x2={W - P.r} y1={y(budget)} y2={y(budget)} stroke="#E53935" strokeWidth={1.2} strokeDasharray="4 3" />
          <text x={W - P.r + 4} y={y(budget) + 4} fontSize={10} fill="#B3261E" fontWeight={700}>
            {short(budget)}
          </text>
        </g>
      )}
      {past.length > 1 && <path d={line(past)} fill="none" stroke="#A50064" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
      {fut.length > 1 && <path d={line(fut)} fill="none" stroke="#A50064" strokeWidth={2} strokeDasharray="5 4" strokeLinecap="round" />}
      {ti >= 0 && (
        <g>
          <line x1={x(ti)} x2={x(ti)} y1={P.t} y2={H - P.b} stroke="#5A4752" strokeOpacity={0.35} strokeWidth={1} />
          <circle cx={x(ti)} cy={y(days[ti]!.cumExpected)} r={3.6} fill="#A50064" stroke="#fff" strokeWidth={1.5} />
          {ti > 2 && ti < days.length - 4 && (
            <text x={x(ti)} y={H - 4} fontSize={10} fill="#5A4752" textAnchor="middle">
              Hôm nay
            </text>
          )}
        </g>
      )}
      {planned >= 0 && <circle cx={x(planned)} cy={y(days[planned]!.cumExpected)} r={4} fill="#FFC14D" stroke="#7A4E00" strokeWidth={1.2} />}
      <text x={W - P.r + 4} y={y(last.cumExpected) + 4} fontSize={10} fill="#24091A" fontWeight={700}>
        {short(last.cumExpected)}
      </text>
      <text x={P.l} y={H - 4} fontSize={10} fill="#5A4752">
        {ddmm(days[0]!.date)}
      </text>
      <text x={W - P.r} y={H - 4} fontSize={10} fill="#5A4752" textAnchor="end">
        {ddmm(last.date)}
      </text>
    </svg>
  );
}

/** Từng ngày tới: cột = mức nên chi theo nhịp; vạch = mức thường chi (trung vị mô phỏng). Cuối tuần tô vàng. */
function DailyBars({ days }: { days: SpendSimDay[] }) {
  const shown = days.slice(0, 14);
  const max = useMemo(() => Math.max(1, ...shown.map((d) => Math.max(d.allowance ?? 0, d.expected))), [shown]);
  if (shown.length === 0) return null;
  return (
    <div className="mt-4">
      <div className="flex h-28 items-end gap-1" role="list" aria-label="Mức nên chi từng ngày tới">
        {shown.map((d) => {
          const a = d.allowance ?? 0;
          return (
            <div key={d.date} role="listitem" aria-label={`${WD_SHORT[d.weekday]} ${ddmm(d.date)}: nên chi ${formatVND(a)}, thường chi ${formatVND(d.expected)}`} className="relative flex h-full flex-1 flex-col justify-end">
              <div
                className={`bar-in w-full rounded-t-[5px] ${isWeekend(d.weekday) ? 'bg-gold' : 'bg-primary/80'}`}
                style={{ height: `${(a / max) * 100}%`, minHeight: a > 0 ? 3 : 0 }}
              />
              <div className="absolute inset-x-0 h-0.5 rounded bg-heading/70" style={{ bottom: `${(d.expected / max) * 100}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex gap-1">
        {shown.map((d) => (
          <span key={d.date} className={`flex-1 text-center text-[10px] font-semibold ${isWeekend(d.weekday) ? 'text-goldink' : 'text-body'}`}>
            {WD_SHORT[d.weekday]}
          </span>
        ))}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-body">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-primary/80" /> Nên chi ngày thường
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-gold" /> Nên chi cuối tuần
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 rounded bg-heading/70" /> Mức bạn thường chi
        </span>
      </p>
    </div>
  );
}

/** Trung bình chi theo thứ, T2 → CN. */
function WeekdayBars({ avg, peak }: { avg: number[]; peak: number | null }) {
  const order = [1, 2, 3, 4, 5, 6, 0];
  const max = Math.max(1, ...avg);
  return (
    <div className="mt-3 grid grid-cols-7 gap-1.5" role="list" aria-label="Trung bình chi theo thứ">
      {order.map((wd) => {
        const v = avg[wd] ?? 0;
        return (
          <div key={wd} role="listitem" aria-label={`${WD_SHORT[wd]}: ${formatVND(v)}`} className="flex flex-col items-center">
            <div className="flex h-20 w-full items-end">
              <div
                className={`bar-in w-full rounded-t-[6px] ${wd === peak ? 'bg-primary' : isWeekend(wd) ? 'bg-gold' : 'bg-primary/35'}`}
                style={{ height: `${(v / max) * 100}%`, minHeight: v > 0 ? 3 : 0 }}
              />
            </div>
            <span className={`mt-1 text-[11px] font-bold ${isWeekend(wd) ? 'text-goldink' : 'text-body'}`}>{WD_SHORT[wd]}</span>
            <span className="num text-[10.5px] text-body">{short(v)}</span>
          </div>
        );
      })}
    </div>
  );
}
