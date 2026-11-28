import { formatVND, isFixedCost, type BudgetStatus, type CategoryBudgetView } from '@app/shared';
import { Icon } from './Icon';

export const APP_NAME = 'Ví Nhỏ';

const BAR: Record<BudgetStatus, string> = {
  green: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-caution',
  over: 'bg-danger',
  none: 'bg-body/50',
};
const TILE: Record<BudgetStatus, string> = {
  green: 'bg-success/10 text-success',
  warning: 'bg-warning/15 text-warnink',
  danger: 'bg-caution/10 text-cautionink',
  over: 'bg-danger/10 text-danger',
  none: 'bg-well text-body',
};

/** Một dòng danh mục: icon, tên, đã chi / hạn mức, thanh tiến độ, nhãn chữ (không chỉ dựa vào màu). */
export function CategoryRow({ c, onAction, actionLabel }: { c: CategoryBudgetView; onAction?: () => void; actionLabel?: string }) {
  const pct = c.pct === null ? 0 : Math.min(1, c.pct);
  // Chi cố định (Hóa đơn) chạm 90% là bình thường: hiển thị trung tính, khớp với nét mặt của Ví.
  const fixedOk = isFixedCost(c.key) && c.status === 'danger';
  const status: BudgetStatus = fixedOk ? 'none' : c.status;
  const note =
    fixedOk
      ? `Chi cố định · còn ${formatVND(c.remaining ?? 0)}`
      : c.limit === null
      ? 'Chưa đặt ngân sách'
      : c.status === 'over'
        ? `Vượt ${formatVND(c.spent - c.limit)}`
        : `Còn ${formatVND(c.remaining ?? 0)}`;
  return (
    <div className="flex items-center gap-3 py-3">
      <span className={`grid h-10 w-10 place-items-center rounded-well ${TILE[status]}`}>
        <Icon name={c.icon} size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="truncate text-[15px] font-semibold text-heading">{c.label}</p>
          <p className="num shrink-0 text-[13px] text-body">
            <span className="font-semibold text-heading">{formatVND(c.spent)}</span>
            {c.limit !== null && <span> / {formatVND(c.limit)}</span>}
          </p>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line/70" aria-hidden>
          <div className={`h-full rounded-full transition-[width] duration-500 ${fixedOk ? 'bg-body/50' : BAR[status]}`} style={{ width: `${pct * 100}%` }} />
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className={`num text-[12px] ${c.status === 'over' ? 'font-semibold text-danger' : 'text-body'}`}>{note}</p>
          {onAction && (
            <button onClick={onAction} className="rounded-full bg-blush px-2.5 py-0.5 text-[12px] font-semibold text-primary hover:bg-primary hover:text-white">
              {actionLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Ô thao tác nhanh trong thẻ tóm tắt (icon 44px + nhãn). */
export function QuickAction({ icon, label, onClick, strong = false }: { icon: string; label: string; onClick: () => void; strong?: boolean }) {
  return (
    <button onClick={onClick} className="group flex flex-col items-center gap-1.5 rounded-well px-1 py-1.5 text-center hover:bg-well">
      <span className={`grid h-11 w-11 place-items-center rounded-[14px] ${strong ? 'bg-primary text-white' : 'bg-blush text-primary'}`}>
        <Icon name={icon} size={20} />
      </span>
      <span className="text-[11.5px] font-semibold leading-tight text-heading">{label}</span>
    </button>
  );
}

export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-extrabold tracking-[-0.02em] text-heading ${className}`}>
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden>
        <path d="M6 13c0-3 2-5 5-5h10c3 0 5 2 5 5l1 10c.3 3-2 5-5 5H10c-3 0-5.3-2-5-5Z" fill="currentColor" className="text-primary" />
        <path d="M8.5 11.5Q16 7 23.5 11.5" fill="none" stroke="#FFC14D" strokeWidth="2" strokeLinecap="round" />
        <circle cx="14.6" cy="7.6" r="2" fill="#FFC14D" />
        <circle cx="17.4" cy="7.6" r="2" fill="#FFC14D" />
        <circle cx="12.5" cy="18" r="1.4" fill="#fff" />
        <circle cx="19.5" cy="18" r="1.4" fill="#fff" />
        <path d="M13.5 21.5q2.5 2 5 0" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      {APP_NAME}
    </span>
  );
}
