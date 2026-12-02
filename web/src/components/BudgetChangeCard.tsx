import { formatVND, type BudgetChangeItem, type BudgetChangeProposal } from '@app/shared';
import { Icon } from './Icon';

export type ProposalState = 'pending' | 'applying' | 'applied' | 'cancelled' | 'expired';

interface Props {
  proposal: BudgetChangeProposal;
  state: ProposalState;
  /** Câu báo khi không áp dụng được (hết hạn, hạn mức đã đổi ở nơi khác…). */
  note?: string | null;
  /** Thẻ ở tin trả lời cuối: gõ "đồng ý"/"thôi" cũng xác nhận/huỷ được. */
  canReply?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Bảng xem trước đổi hạn mức trong chat: mỗi danh mục hiện hạn mức cũ → mới, phần chênh và còn lại sau khi đổi.
 * Chưa có gì được ghi cho tới khi người dùng bấm "Xác nhận"; mọi số do API tính.
 */
export function BudgetChangeCard({ proposal: p, state, note, canReply = false, onConfirm, onCancel }: Props) {
  const open = state === 'pending' || state === 'applying';
  return (
    <section
      aria-label={`Đề xuất đổi ngân sách ${p.period_label}`}
      className={`mt-2 max-w-[92%] overflow-hidden rounded-well border bg-white shadow-panel transition-opacity ${
        state === 'cancelled' || state === 'expired' ? 'border-line opacity-75' : open ? 'border-primary/30' : 'border-line'
      }`}
    >
      <header className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
        <span className="tile-soft grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-blush text-primary">
          <Icon name={p.transfer ? 'transfer' : 'edit'} size={17} />
        </span>
        <div className="min-w-0">
          <p className="text-[14px] font-bold leading-tight text-heading">{p.transfer ? 'Chuyển tiền giữa các mục' : 'Đổi ngân sách'}</p>
          <p className="text-[12px] text-body">
            {p.period_label} · {open ? 'chờ bạn xác nhận' : state === 'applied' ? 'đã áp dụng' : 'không áp dụng'}
          </p>
        </div>
      </header>

      <ul className="divide-y divide-line px-3">
        {p.items.map((i) => (
          <Row key={i.key} item={i} daysLeft={p.days_left} />
        ))}
      </ul>

      {!p.transfer && p.total_proposed !== p.total_current && (
        <div className="num flex items-baseline justify-between gap-2 border-t border-line bg-well/60 px-3 py-2 text-[12.5px] text-body">
          <span>Tổng ngân sách</span>
          <span>
            {formatVND(p.total_current)} → <span className="font-bold text-heading">{formatVND(p.total_proposed)}</span>
          </span>
        </div>
      )}

      <footer className="border-t border-line px-3 py-2.5">
        {open ? (
          <div className="flex gap-2">
            <button
              onClick={onCancel}
              disabled={state === 'applying'}
              className="press min-h-[44px] flex-1 rounded-well border border-line bg-white px-3 text-[14px] font-bold text-heading hover:bg-well disabled:opacity-40"
            >
              Huỷ
            </button>
            <button
              onClick={onConfirm}
              disabled={state === 'applying'}
              aria-busy={state === 'applying'}
              className="press inline-flex min-h-[44px] flex-[1.4] items-center justify-center gap-1.5 rounded-well bg-primary px-3 text-[14px] font-bold text-white hover:bg-accent disabled:opacity-60"
            >
              {state === 'applying' ? (
                'Đang áp dụng…'
              ) : (
                <>
                  <Icon name="check" size={16} duo={false} /> Xác nhận
                </>
              )}
            </button>
          </div>
        ) : (
          <p
            role="status"
            className={`flex items-center gap-1.5 text-[13px] font-semibold ${state === 'applied' ? 'text-successink' : state === 'expired' ? 'text-warnink' : 'text-body'}`}
          >
            <Icon name={state === 'applied' ? 'check' : 'x'} size={15} duo={false} />
            {state === 'applied' ? 'Đã áp dụng, Tổng quan đã cập nhật' : state === 'cancelled' ? 'Đã huỷ, ngân sách giữ nguyên' : (note ?? 'Đề xuất đã hết hạn')}
          </p>
        )}
        {open && canReply && <p className="mt-1.5 text-center text-[12px] text-body">Hoặc trả lời "đồng ý" / "thôi"</p>}
      </footer>
    </section>
  );
}

function Row({ item: i, daysLeft }: { item: BudgetChangeItem; daysLeft: number }) {
  const delta = i.proposed - (i.current ?? 0);
  return (
    <li className="flex gap-2.5 py-2.5">
      <span className="tile-soft mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-well text-heading">
        <Icon name={i.icon} size={16} />
      </span>
      <div className="num min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="truncate text-[14px] font-semibold text-heading">{i.label}</p>
          <span className="shrink-0 rounded-full bg-well px-1.5 py-px text-[12px] font-bold text-heading">
            {delta > 0 ? '+' : '−'}
            {formatVND(Math.abs(delta))}
          </span>
        </div>
        <p className="mt-0.5 text-[13px] text-body">
          {i.current === null ? <span>Chưa đặt</span> : <span className="line-through decoration-body/50">{formatVND(i.current)}</span>}
          <span aria-hidden> → </span>
          <span className="sr-only"> thành </span>
          <span className="font-bold text-heading">{formatVND(i.proposed)}</span>
        </p>
        <p className={`mt-0.5 text-[12px] ${i.remaining_after < 0 ? 'font-semibold text-dangerink' : 'text-body'}`}>
          {i.remaining_after < 0
            ? `Đã chi ${formatVND(i.spent)}, vẫn vượt ${formatVND(-i.remaining_after)}`
            : `Đã chi ${formatVND(i.spent)} · còn ${formatVND(i.remaining_after)}${i.per_day_after > 0 && daysLeft > 1 ? ` · ~${formatVND(i.per_day_after)}/ngày` : ''}`}
        </p>
      </div>
    </li>
  );
}
