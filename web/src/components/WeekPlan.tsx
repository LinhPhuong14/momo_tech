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
  // Chuỗi ngày ở đầu màn đã tính hôm nay nếu đang trong mức; đếm tuần cũng vậy để hai con số không cãi nhau
  // (QC bắt bẻ 01/12, NT-027: "1 ngày liên tiếp" cạnh "0/7"). Số chuỗi đã có ở đầu màn nên bỏ viên "N ngày liền" ở đây.
  const today = plan.days.find((d) => d.status === 'today');
  const todayIn = !!today && today.budget !== null && today.spent <= today.budget;
  const kept = plan.kept_days + (todayIn ? 1 : 0);
  return (
    <section className="rounded-panel bg-white p-5 shadow-panel" aria-labelledby="week-h">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="week-h" className="text-[15px] font-bold">
            Thử thách tuần này
          </h2>
          <p className="num mt-0.5 text-[13px] text-body">
            Tuần này: {kept}/7 ngày chi trong mức{todayIn ? ', tính cả hôm nay đang trong mức' : ''}. Đã chi {formatVND(plan.spent)}, mức cả tuần là {formatVND(plan.target)}.
          </p>
        </div>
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
              <span className={`text-[12px] font-semibold ${d.status === 'today' ? 'text-primary' : 'text-body'}`}>{d.weekday}</span>
              <span className="num text-[12px] text-body">{d.budget === null ? '·' : shortK(d.budget)}</span>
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

/**
 * Trợ lý mua sắm, nằm trong thẻ mức chi hôm nay (gộp "Giữ mức hôm nay" vào, Linh góp ý 02/12): món vừa phần còn lại
 * của hôm nay, ưu tiên món có ưu đãi MoMo. Câu hỏi cách giữ chuỗi hôm nay nằm ở thẻ StreakTipCard.
 */
export function TodayShopping({ plan }: { plan: WeekPlanResponse }) {
  const s = plan.shopping;
  // Kế hoạch trước, món sau (QC 02/12, như trợ lý mua sắm trong chat): còn bao nhiêu hôm nay, một bữa tới mức này thì
  // phần còn lại của ngày còn ít nhất bao nhiêu. Mức, đã chi của hôm nay đã có ở thẻ ngay phía trên nên không nhắc lại.
  const left = plan.today_left;
  const lead =
    left === null || left <= 0
      ? null
      : s.budget < left
        ? `Hôm nay còn ${formatVND(left)}. Một bữa dưới ${formatVND(s.budget)} thì còn ít nhất ${formatVND(left - s.budget)} cho phần còn lại của ngày.`
        : `Hôm nay còn ${formatVND(left)}: món dưới mức này thì cả ngày vẫn trong mức.`;
  return (
    <div id="shop-h" className="scroll-mt-4">
      <p className="text-[14px] font-bold text-heading">Gợi ý cho bữa tiếp theo</p>
      {/* Giá trần là mức một bữa (meal_cap), không phải cả phần còn lại của ngày (Linh 02/12) */}
      <p className="num mt-0.5 text-[13px] text-body">{lead ?? `Món dưới ${formatVND(s.budget)} cho một bữa, để cả ngày vẫn trong mức.`}</p>
      {s.cards.length > 0 ? (
        <div className="scroll-fade-x no-scrollbar -mx-5 mt-3 flex snap-x gap-2.5 overflow-x-auto px-5 pb-1">
          {s.cards.map((c) => (
            <RecCard key={c.id} card={c} />
          ))}
        </div>
      ) : (
        <p className="mt-3 rounded-well bg-well px-3 py-2 text-[13px] text-body">{s.message ?? 'Chưa có gợi ý cho mức này.'}</p>
      )}
      <p className="mt-2 text-[12px] text-body">Ví dụ minh hoạ từ danh sách món mẫu; giá chỉ để tham khảo.</p>
    </div>
  );
}
