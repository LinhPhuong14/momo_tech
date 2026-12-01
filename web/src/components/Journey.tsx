import { formatVND } from '@app/shared';
import { useApp } from '../app/AppContext';
import { Link } from '../router';
import { Icon } from './Icon';
import { useWeekPlan } from './WeekPlan';

/**
 * Hành trình 6 bước (họp UAT 30/11): Đặt ngân sách → Xem tình trạng → Mô phỏng → Thử thách tuần → Trợ lý mua sắm →
 * Báo cáo ngày. Một dải bước trên Tổng quan để người mới hiểu thứ tự và người quen nhảy thẳng tới bước cần làm;
 * mỗi bước có một dòng trạng thái lấy từ số liệu thật.
 */
export function Journey() {
  const { dash } = useApp();
  const { plan } = useWeekPlan();
  const hasBudget = !!dash && dash.categories.some((c) => c.limit !== null);
  const left = dash ? dash.totalLimit - dash.totalSpent : 0;
  const steps: { n: number; icon: string; title: string; note: string; href: string; done?: boolean; current?: boolean }[] = [
    { n: 1, icon: 'settings', title: 'Đặt ngân sách', note: hasBudget ? `${dash!.categories.filter((c) => c.limit !== null).length} mục chi` : 'Chưa đặt', href: '/budget/setup', done: hasBudget },
    { n: 2, icon: 'home', title: 'Tình trạng', note: hasBudget ? `Còn ${formatVND(Math.max(0, left))}` : 'Cần ngân sách', href: '/dashboard', current: true },
    { n: 3, icon: 'trend', title: 'Thử trước', note: 'Cuối kỳ lương ra sao', href: '/simulate' },
    { n: 4, icon: 'flame', title: 'Thử thách tuần', note: plan?.today_budget != null ? `Hôm nay ${formatVND(plan.today_budget)}` : 'Mức từng ngày', href: '/streak' },
    { n: 5, icon: 'tag', title: 'Mua sắm vừa túi', note: plan?.today_left != null ? `Còn ${formatVND(plan.today_left)}` : 'Gợi ý + ưu đãi', href: '/streak#shop-h' },
    { n: 6, icon: 'calendar', title: 'Báo cáo ngày', note: plan?.report ? (plan.report.kept ? 'Hôm qua giữ được' : 'Hôm qua vượt mức') : 'Sáng mai có', href: '/streak#report-h' },
  ];
  return (
    <section className="mt-5" aria-labelledby="journey-h">
      <h2 id="journey-h" className="px-5 text-[15px] font-bold">
        Hành trình của bạn
      </h2>
      <ol className="scroll-fade-x no-scrollbar mt-2 flex snap-x gap-2.5 overflow-x-auto px-4 pb-1">
        {steps.map((s) => (
          <li key={s.n} className="snap-start">
            <Link
              href={s.href}
              aria-current={s.current ? 'step' : undefined}
              className={`press flex h-full w-[132px] flex-col rounded-panel p-3.5 shadow-panel ${s.current ? 'bg-gradient-to-br from-accent to-primary text-white' : 'bg-white text-heading'}`}
            >
              <span className="flex items-center justify-between">
                <span className={`grid h-9 w-9 place-items-center rounded-full ${s.current ? 'bg-white/20 text-white' : 'bg-blush text-primary'}`}>
                  <Icon name={s.icon} size={18} />
                </span>
                <span className={`num text-[12px] font-bold ${s.current ? 'text-white/80' : s.done ? 'text-successink' : 'text-body'}`}>
                  {s.done ? <Icon name="check" size={16} duo={false} /> : `0${s.n}`.slice(-2)}
                </span>
              </span>
              <span className="mt-2.5 text-[14px] font-semibold leading-tight">{s.title}</span>
              <span className={`num mt-0.5 text-[12px] leading-snug ${s.current ? 'text-white/85' : 'text-body'}`}>{s.note}</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
