import { formatVND, type SplitDraft } from '@app/shared';
import { Icon } from './Icon';

/**
 * Bản nháp chia tiền trong chat ("chia tiền lẩu 4 người 1tr2"): ai trả lại bao nhiêu, phần của mình. Chưa tạo gì: nút mở
 * màn Chia tiền nhóm điền sẵn, người dùng chọn tài khoản nhận rồi bấm Tạo để có mã QR từng người. Không truyền `onOpen`
 * (bản /demo) thì chỉ hiện số.
 */
export function SplitDraftCard({ draft, onOpen }: { draft: SplitDraft; onOpen?: () => void }) {
  return (
    <section aria-label={`Chia tiền: ${draft.title}`} className="mt-2 max-w-[92%] overflow-hidden rounded-well border border-primary/30 bg-white shadow-panel">
      <header className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
        <span className="tile-soft grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-blush text-primary">
          <Icon name="users" size={17} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[14px] font-bold leading-tight text-heading">{draft.title}</p>
          <p className="num text-[12px] text-body">
            Tổng {formatVND(draft.total)} · {draft.members.length + 1} người
          </p>
        </div>
      </header>
      <ul className="num divide-y divide-line px-3">
        {draft.members.map((m, i) => (
          <li key={i} className="flex items-baseline justify-between gap-2 py-2 text-[13.5px]">
            <span className="truncate font-semibold text-heading">{m.name}</span>
            <span className="shrink-0 font-bold text-heading">{formatVND(m.amount)}</span>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-2 py-2 text-[13.5px] text-body">
          <span>Phần của bạn</span>
          <span className="shrink-0 font-semibold">{formatVND(draft.own_share)}</span>
        </li>
      </ul>
      <footer className="border-t border-line px-3 py-2.5">
        {onOpen ? (
          <button
            onClick={onOpen}
            className="press inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-well bg-primary px-3 text-[14px] font-bold text-white hover:bg-accent"
          >
            <Icon name="transfer" size={16} duo={false} /> Tạo mã QR chia tiền
          </button>
        ) : (
          <p className="text-[12.5px] text-body">Mở Cài đặt → Chia tiền nhóm để tạo mã QR cho từng người.</p>
        )}
        <p className="mt-1.5 text-center text-[11.5px] text-body">Chưa tạo gì cho tới khi bạn chọn tài khoản nhận và bấm Tạo.</p>
      </footer>
    </section>
  );
}
