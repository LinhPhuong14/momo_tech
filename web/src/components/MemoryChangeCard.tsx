import type { MemoryChangeProposal } from '@app/shared';
import type { ProposalState } from './BudgetChangeCard';
import { Icon } from './Icon';

interface Props {
  proposal: MemoryChangeProposal;
  state: ProposalState;
  /** Câu báo khi không lưu được (hết hạn, đã nhớ rồi, đã đủ số ghi nhớ…). */
  note?: string | null;
  /** Thẻ ở tin trả lời cuối: gõ "đồng ý"/"thôi" cũng lưu/huỷ được. */
  canReply?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Thẻ "Ví ghi nhớ" trong chat: hiện đúng câu Ví sẽ nhớ (hoặc quên). Chưa lưu gì cho tới khi người dùng bấm Lưu / Xoá.
 * Xem và xoá các điều đã nhớ ở Cài đặt → Ví ghi nhớ.
 */
export function MemoryChangeCard({ proposal: p, state, note, canReply = false, onConfirm, onCancel }: Props) {
  const open = state === 'pending' || state === 'applying';
  const add = p.kind === 'add';
  return (
    <section
      aria-label={add ? 'Ví ghi nhớ điều này' : 'Ví quên điều này'}
      className={`mt-2 max-w-[92%] overflow-hidden rounded-well border bg-white shadow-panel transition-opacity ${
        state === 'cancelled' || state === 'expired' ? 'border-line opacity-75' : open ? 'border-primary/30' : 'border-line'
      }`}
    >
      <header className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
        <span className="tile-soft grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-blush text-primary">
          <Icon name="book" size={17} />
        </span>
        <div className="min-w-0">
          <p className="text-[14px] font-bold leading-tight text-heading">{add ? 'Ví ghi nhớ' : 'Ví quên điều này'}</p>
          <p className="text-[12px] text-body">
            {open ? (add ? 'dùng cho các lần chat sau · chờ bạn lưu' : 'chờ bạn xác nhận') : state === 'applied' ? (add ? 'đã nhớ' : 'đã quên') : 'không thay đổi'}
          </p>
        </div>
      </header>

      <blockquote className={`px-3 py-2.5 text-[14px] leading-snug text-heading ${add ? '' : 'line-through decoration-body/50'}`}>“{p.text}”</blockquote>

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
                'Đang lưu…'
              ) : (
                <>
                  <Icon name={add ? 'check' : 'x'} size={16} duo={false} /> {add ? 'Lưu' : 'Xoá'}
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
            {state === 'applied' ? (add ? 'Đã nhớ · xem ở Cài đặt → Ví ghi nhớ' : 'Đã quên') : state === 'cancelled' ? 'Đã huỷ' : (note ?? 'Thẻ đã hết hạn')}
          </p>
        )}
        {open && canReply && <p className="mt-1.5 text-center text-[11.5px] text-body">Hoặc trả lời "đồng ý" / "thôi"</p>}
      </footer>
    </section>
  );
}
