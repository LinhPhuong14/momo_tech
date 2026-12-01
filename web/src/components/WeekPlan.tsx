import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { formatVND, type WeekPlanDay, type WeekPlanResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Link } from '../router';
import { Icon } from './Icon';
import { RecCard } from './RecCards';

/** Khoản chi sắp tới người dùng đã thêm ở màn Mô phỏng (lưu trên máy), trong tuần này. */
function plannedThisWeek(weekStart: string): { date: string; amount: number; label: string }[] {
  try {
    const saved = JSON.parse(localStorage.getItem('vi.sim.scenario.current') ?? 'null') as { planned?: { date?: string; amount?: number; label?: string }[] } | null;
    return (saved?.planned ?? [])
      .filter((p): p is { date: string; amount: number; label: string } => typeof p.date === 'string' && typeof p.amount === 'number' && p.amount > 0)
      .filter((p) => p.date >= weekStart)
      .map((p) => ({ date: p.date, amount: Math.round(p.amount), label: (p.label || 'Khoản sắp tới').slice(0, 60) }));
  } catch {
    return [];
  }
}

const mondayOf = (today: string) => {
  const d = new Date(`${today}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
};
const shortK = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1).replace('.0', '').replace('.', ',')}tr` : `${Math.round(v / 1000)}k`);

/** Tải thử thách tuần; tải lại khi số liệu Tổng quan đổi (vừa thêm/sửa khoản chi). */
export function useWeekPlan() {
  const { dash } = useApp();
  const [plan, setPlan] = useState<WeekPlanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    api.week({ planned: plannedThisWeek(mondayOf(today)) }).then(
      (p) => {
        setPlan(p);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load, dash]);
  return { plan, error, reload: load };
}

const DAY_TONE: Record<WeekPlanDay['status'], string> = {
  kept: 'bg-success',
  no_spend: 'bg-success/50',
  over: 'bg-danger',
  today: 'bg-gradient-to-t from-primary to-accent',
  future: 'bg-line',
  no_goal: 'bg-line',
};
const DAY_NOTE: Record<WeekPlanDay['status'], string> = {
  kept: 'giữ được',
  no_spend: 'không chi',
  over: 'vượt',
  today: 'hôm nay',
  future: 'sắp tới',
  no_goal: 'chưa có ngân sách',
};

/**
 * Thử thách tuần (gộp thử thách tuần + streak): mỗi ngày một mức riêng, cột cao theo mức đã chi so với mức của ngày,
 * ngày có khoản chi sắp tới có chấm vàng. Một hàng 7 cột thay cho hai tính năng trùng nhau trước đây.
 */
export function WeekStrip({ plan }: { plan: WeekPlanResponse }) {
  const pct = plan.target > 0 ? Math.min(1, plan.spent / plan.target) : 0;
  const peak = Math.max(1, ...plan.days.map((d) => Math.max(d.budget ?? 0, d.spent)));
  return (
    <section className="rounded-panel bg-white p-5 shadow-panel" aria-labelledby="week-h">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="week-h" className="text-[15px] font-bold">
            Thử thách tuần này
          </h2>
          <p className="num mt-0.5 text-[13px] text-body">
            Tuần này: {plan.kept_days}/7 ngày chi trong mức. Đã chi {formatVND(plan.spent)}, mức cả tuần là {formatVND(plan.target)}.
          </p>
        </div>
        <span className="num shrink-0 rounded-full bg-blush px-2.5 py-1 text-[12.5px] font-bold text-primary">{plan.streak} ngày liền</span>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-well"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={plan.target}
        aria-valuenow={Math.min(plan.spent, plan.target)}
        aria-label={`Đã chi ${formatVND(plan.spent)} trên mức cả tuần ${formatVND(plan.target)}`}
      >
        <div className="bar-in h-full rounded-full bg-gradient-to-r from-accent to-primary" style={{ width: `${pct * 100}%` }} />
      </div>
      <ol className="mt-4 grid grid-cols-7 gap-1.5" aria-label="Mức chi từng ngày trong tuần">
        {plan.days.map((d, i) => {
          const h = d.status === 'future' ? (d.budget ?? 0) / peak : d.spent / peak;
          return (
            <li
              key={d.date}
              className="flex flex-col items-center gap-1"
              aria-label={`${d.weekday}: mức ${d.budget === null ? 'chưa có' : formatVND(d.budget)}${d.status !== 'future' ? `, đã chi ${formatVND(d.spent)}` : ''}, ${DAY_NOTE[d.status]}${d.planned ? `, có khoản sắp tới ${formatVND(d.planned)}` : ''}`}
            >
              <span className="relative flex h-16 w-full items-end overflow-hidden rounded-[8px] bg-well">
                {d.budget !== null && <span className="absolute inset-x-0 border-t border-dashed border-body/30" style={{ bottom: `${((d.budget ?? 0) / peak) * 100}%` }} />}
                <span
                  className={`cell-in block w-full rounded-[8px] ${DAY_TONE[d.status]} ${d.status === 'future' ? 'opacity-60' : ''}`}
                  style={{ height: `${Math.max(d.status === 'future' || d.spent > 0 ? 6 : 0, h * 100)}%`, '--i': i } as CSSProperties}
                />
                {d.planned > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-gold ring-2 ring-white" />}
              </span>
              <span className={`text-[11px] font-semibold ${d.status === 'today' ? 'text-primary' : 'text-body'}`}>{d.weekday}</span>
              <span className="num text-[10.5px] text-body">{d.budget === null ? '·' : shortK(d.budget)}</span>
            </li>
          );
        })}
      </ol>
      {plan.planned.length > 0 && (
        <p className="mt-3 flex items-start gap-1.5 text-[12.5px] leading-snug text-body">
          <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-gold" aria-hidden />
          Đã tính khoản sắp tới từ màn Mô phỏng: {plan.planned.map((p) => `${p.label} ${formatVND(p.amount)}`).join(', ')}.
        </p>
      )}
      <p className="mt-2 text-[12px] leading-snug text-body">Mỗi ngày bạn có một mức chi riêng (không tính hóa đơn cố định). Chi không quá mức đó là được thêm 1 ngày vào chuỗi.</p>
    </section>
  );
}

/** Báo cáo ngày (sáng hôm sau): giữ chuỗi hay không, tiền có thể bớt nếu trả bằng MoMo, tiến độ tuần. */
export function DailyReportCard({ plan }: { plan: WeekPlanResponse }) {
  const r = plan.report;
  if (!r) return null;
  return (
    <section className="rounded-panel bg-white p-5 shadow-panel" aria-labelledby="report-h">
      <div className="flex items-center gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${r.kept ? 'bg-mintsoft text-mintink' : 'bg-danger/10 text-dangerink'}`}>
          <Icon name={r.kept ? 'check' : 'flame'} size={20} />
        </span>
        <div className="min-w-0">
          <h2 id="report-h" className="text-[15px] font-bold">
            Báo cáo hôm qua
          </h2>
          <p className="num text-[12.5px] text-body">
            {r.date.slice(8, 10)}/{r.date.slice(5, 7)} · tuần này giữ được {plan.kept_days} ngày
          </p>
        </div>
      </div>
      <p className="num mt-3 text-[14px] leading-relaxed text-heading">{r.line}</p>
      {r.momo_savings > 0 ? (
        <p className="num mt-2 rounded-well bg-blush px-3 py-2 text-[13px] leading-snug text-heading">
          Ví dụ minh hoạ từ ưu đãi mẫu, chưa phải ưu đãi thật: trả bằng MoMo cho {r.momo_txns} khoản hôm qua có thể bớt khoảng <b className="text-primary">{formatVND(r.momo_savings)}</b>.
        </p>
      ) : (
        <p className="mt-2 text-[12.5px] text-body">Hôm qua không có khoản nào khớp ưu đãi MoMo.</p>
      )}
    </section>
  );
}

/** Trợ lý mua sắm trong ngữ cảnh thử thách: món vừa phần còn lại của hôm nay, ưu tiên món có ưu đãi MoMo. */
export function TodayShopping({ plan }: { plan: WeekPlanResponse }) {
  const s = plan.shopping;
  return (
    <section className="rounded-panel bg-white p-5 shadow-panel" aria-labelledby="shop-h">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="shop-h" className="text-[15px] font-bold">
          Giữ mức hôm nay
        </h2>
        <span className="num text-[13px] font-semibold text-primary">còn {formatVND(s.budget)}</span>
      </div>
      <p className="mt-0.5 text-[13px] text-body">Gợi ý vừa phần còn lại của hôm nay để không làm đứt chuỗi.</p>
      {s.cards.length > 0 ? (
        <div className="scroll-fade-x no-scrollbar -mx-5 mt-3 flex snap-x gap-2.5 overflow-x-auto px-5 pb-1">
          {s.cards.map((c) => (
            <RecCard key={c.id} card={c} />
          ))}
        </div>
      ) : (
        <p className="mt-3 rounded-well bg-well px-3 py-2 text-[13px] text-body">{s.message ?? 'Chưa có gợi ý cho mức này.'}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href="/chat" className="press inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-blush px-3.5 text-[13.5px] font-semibold text-primary">
          <Icon name="chat" size={16} /> Hỏi trợ lý
        </Link>
        <Link href="/suggestions" className="press inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-well px-3.5 text-[13.5px] font-semibold text-heading">
          <Icon name="tag" size={16} /> Ưu đãi đối tác
        </Link>
      </div>
      <p className="mt-2 text-[11.5px] text-body">Ví dụ minh hoạ từ danh mục mẫu; giá chỉ để tham khảo.</p>
    </section>
  );
}
