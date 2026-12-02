import { useApp } from '../app/AppContext';
import { Link } from '../router';
import { Icon } from './Icon';

type Step = { n: number; icon: string; title: string; href?: string; onClick?: () => void; done?: boolean };

/**
 * Hành trình 4 bước (Linh góp ý 02/12): Đặt ngân sách → Mô phỏng → Chốt ngân sách → Ghi chép chi tiêu.
 * Thẻ chỉ còn số bước và tên bước, không còn dòng trạng thái; bước đầu tiên chưa xong được tô nổi.
 * "Đặt ngân sách" và "Chốt ngân sách" cùng mở bảng sửa ngân sách tại chỗ, "Ghi chép chi tiêu" mở ô thêm khoản chi.
 */
export function Journey() {
  const { dash, openAdd, openBudget } = useApp();
  const hasBudget = !!dash && dash.categories.some((c) => c.limit !== null);
  const steps: Step[] = [
    { n: 1, icon: 'settings', title: 'Đặt ngân sách', onClick: openBudget, done: hasBudget },
    { n: 2, icon: 'trend', title: 'Mô phỏng', href: '/simulate' },
    { n: 3, icon: 'check', title: 'Chốt ngân sách', onClick: openBudget },
    { n: 4, icon: 'edit', title: 'Ghi chép chi tiêu', onClick: openAdd },
  ];
  const current = steps.find((s) => !s.done)?.n;
  // Đã đặt ngân sách thì hành trình chỉ còn là lối tắt: một hàng viên thuốc gọn ở cuối trang (QC UX 02/12, U1)
  if (hasBudget) {
    return (
      <section className="mt-5" aria-labelledby="journey-h">
        <h2 id="journey-h" className="px-5 text-[15px] font-bold">
          Hành trình của bạn
        </h2>
        <ol className="scroll-fade-x no-scrollbar mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
          {steps.map((s) => {
            const cls = 'press inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full bg-white py-1.5 pl-1.5 pr-3.5 text-[14px] font-semibold text-heading shadow-panel hover:bg-blush';
            const body = (
              <>
                <span className={`grid h-8 w-8 place-items-center rounded-full ${s.done ? 'bg-success/[0.12] text-successink' : 'bg-blush text-primary'}`}>
                  <Icon name={s.done ? 'check' : s.icon} size={16} duo={false} />
                </span>
                {s.title}
                {s.done && <span className="sr-only">, đã xong</span>}
              </>
            );
            return (
              <li key={s.n}>
                {s.href ? (
                  <Link href={s.href} className={cls}>
                    {body}
                  </Link>
                ) : (
                  <button type="button" onClick={s.onClick} className={cls}>
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    );
  }
  return (
    <section className="mt-5" aria-labelledby="journey-h">
      <h2 id="journey-h" className="px-5 text-[15px] font-bold">
        Hành trình của bạn
      </h2>
      <ol className="scroll-fade-x no-scrollbar mt-2 flex snap-x gap-2.5 overflow-x-auto px-4 pb-1">
        {steps.map((s) => {
          const on = s.n === current;
          const cls = `press flex h-full w-[120px] flex-col rounded-panel p-3.5 text-left shadow-panel ${on ? 'bg-gradient-to-br from-accent to-primary text-white' : 'bg-white text-heading'}`;
          const body = (
            <>
              <span className="flex items-center justify-between">
                <span className={`grid h-9 w-9 place-items-center rounded-full ${on ? 'bg-white/20 text-white' : 'bg-blush text-primary'}`}>
                  <Icon name={s.icon} size={18} />
                </span>
                <span className={`num inline-flex items-center gap-0.5 text-[12px] font-bold ${on ? 'text-white/80' : s.done ? 'text-successink' : 'text-body'}`}>
                  {s.done && <Icon name="check" size={14} duo={false} />}
                  <span aria-hidden>{`0${s.n}`.slice(-2)}</span>
                  {s.done && <span className="sr-only">đã xong</span>}
                </span>
              </span>
              <span className="mt-2.5 text-[14px] font-semibold leading-tight">{s.title}</span>
            </>
          );
          return (
            <li key={s.n} className="snap-start">
              {s.href ? (
                <Link href={s.href} aria-current={on ? 'step' : undefined} className={cls}>
                  {body}
                </Link>
              ) : (
                <button type="button" onClick={s.onClick} aria-current={on ? 'step' : undefined} className={cls}>
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
