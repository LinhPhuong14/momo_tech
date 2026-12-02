import type { CSSProperties } from 'react';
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
  green: 'bg-success/[0.12] text-successink',
  warning: 'bg-warning/15 text-warnink',
  danger: 'bg-caution/10 text-cautionink',
  over: 'bg-danger/10 text-dangerink',
  none: 'bg-well text-body',
};

/** Một dòng danh mục: icon, tên, đã chi / hạn mức, thanh tiến độ, nhãn chữ (không chỉ dựa vào màu). */
export function CategoryRow({ c, onAction, actionLabel, index = 0 }: { c: CategoryBudgetView; onAction?: () => void; actionLabel?: string; index?: number }) {
  const pct = c.pct === null ? 0 : Math.min(1, c.pct);
  // Chi cố định (Hóa đơn) chạm 90% là bình thường: hiển thị trung tính, khớp với nét mặt của Ví.
  const fixedOk = isFixedCost(c.key) && c.status === 'danger';
  const status: BudgetStatus = fixedOk ? 'none' : c.status;
  const note =
    fixedOk
      ? `Khoản trả hằng tháng · còn ${formatVND(c.remaining ?? 0)}`
      : c.limit === null
      ? 'Chưa đặt ngân sách'
      : c.status === 'over'
        ? `Vượt ${formatVND(c.spent - c.limit)}`
        : `Còn ${formatVND(c.remaining ?? 0)}`;
  return (
    <div className="flex items-center gap-3 py-3">
      <span className={`tile-soft grid h-10 w-10 place-items-center rounded-well ${TILE[status]}`}>
        <Icon name={c.icon} size={20} />
      </span>
      <div className="min-w-0 flex-1">
        {/* Hẹp quá thì số tiền xuống dòng (căn phải) thay vì cắt tên danh mục */}
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <p className="min-w-0 max-w-full truncate text-[15px] font-semibold text-heading">{c.label}</p>
          <p className="num ml-auto shrink-0 text-[13px] text-body">
            <span className="font-semibold text-heading">{formatVND(c.spent)}</span>
            {c.limit !== null && <span> / {formatVND(c.limit)}</span>}
          </p>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line/70" aria-hidden>
          <div
            className={`bar-in h-full rounded-full transition-[width] duration-700 ease-out ${fixedOk ? 'bg-body/50' : BAR[status]}`}
            style={{ width: `${pct * 100}%`, '--i': index } as CSSProperties}
          />
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className={`num text-[12px] ${c.status === 'over' ? 'font-semibold text-danger' : 'text-body'}`}>{note}</p>
          {onAction && (
            <button onClick={onAction} aria-label={`${actionLabel} cho mục ${c.label}`} className="press relative rounded-full bg-blush px-2.5 py-0.5 text-[12px] font-semibold text-primary before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-[''] hover:bg-primary hover:text-white">
              {actionLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Màu chip thao tác nhanh: magenta cho việc chính, vàng / bạc hà của Ví cho việc phụ, trung tính cho cài đặt. */
export type ActionTone = 'primary' | 'blush' | 'gold' | 'mint' | 'neutral';
const ACTION_TONE: Record<ActionTone, { pill: string; icon: string }> = {
  primary: { pill: 'chip-primary text-white', icon: 'bg-white/95 text-primary' },
  blush: { pill: 'chip-blush text-heading', icon: 'bg-white text-primary' },
  gold: { pill: 'chip-gold text-heading', icon: 'bg-white text-goldink' },
  mint: { pill: 'chip-mint text-heading', icon: 'bg-white text-mintink' },
  neutral: { pill: 'bg-well text-heading', icon: 'bg-white text-heading' },
};

/** Chip thao tác nhanh dạng viên thuốc: nền màu nhạt chuyển sắc, icon trong vòng tròn trắng, nhãn một dòng. */
export function QuickAction({ icon, label, onClick, strong = false, tone }: { icon: string; label: string; onClick: () => void; strong?: boolean; tone?: ActionTone }) {
  const t = ACTION_TONE[tone ?? (strong ? 'primary' : 'blush')];
  return (
    <button onClick={onClick} className={`press group inline-flex min-h-12 max-w-full items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4 text-left text-[14px] font-semibold leading-tight transition-[filter] hover:brightness-[1.03] ${t.pill}`}>
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full shadow-[0_2px_6px_-2px_rgba(107,0,64,0.2)] ${t.icon}`}>
        <Icon name={icon} size={18} />
      </span>
      <span className="min-w-0">{label}</span>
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
