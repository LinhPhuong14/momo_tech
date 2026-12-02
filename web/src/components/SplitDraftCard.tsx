import { useState } from 'react';
import { formatVND, type SplitDraft } from '@app/shared';
import { Icon } from './Icon';

/**
 * Bản nháp chia tiền trong chat ("chia tiền lẩu 4 người 1tr2"): ai trả lại bao nhiêu, phần của mình. Chưa tạo gì: nút mở
 * màn Chia tiền nhóm điền sẵn, người dùng chọn tài khoản nhận rồi bấm Tạo để có mã QR từng người. Không truyền `onOpen`
 * (bản /demo) thì chỉ hiện số.
 */
/** Tên chưa đặt do máy chủ điền: "Người 2", "Người 3"… */
const isPlaceholder = (name: string) => /^Người \d+$/.test(name.trim());

export function SplitDraftCard({ draft, onOpen }: { draft: SplitDraft; onOpen?: (draft: SplitDraft) => void }) {
  // Người hay chia cùng (#14): chạm một tên là thay vào ô "Người 2…" đầu tiên còn trống; chạm lại thì trả về như cũ
  const [members, setMembers] = useState(draft.members);
  // Tên đã điền vào các ô vốn là "Người 2…"; tên người dùng tự nêu thì không lặp lại thành nút
  const picked = new Set(members.filter((m, i) => isPlaceholder(draft.members[i]?.name ?? '') && !isPlaceholder(m.name)).map((m) => m.name));
  const named = new Set(draft.members.filter((m) => !isPlaceholder(m.name)).map((m) => m.name));
  const free = members.findIndex((m) => isPlaceholder(m.name));
  const chips = (draft.suggested_people ?? []).filter((n) => !named.has(n)).slice(0, 6);
  const toggle = (name: string) =>
    setMembers((ms) => {
      const at = ms.findIndex((m, i) => m.name === name && isPlaceholder(draft.members[i]?.name ?? ''));
      if (at >= 0) return ms.map((m, i) => (i === at ? { ...m, name: draft.members[i]!.name } : m));
      const slot = ms.findIndex((m) => isPlaceholder(m.name));
      return slot < 0 ? ms : ms.map((m, i) => (i === slot ? { ...m, name } : m));
    });
  const current = { ...draft, members };
  return (
    <section aria-label={`Chia tiền: ${draft.title}`} className="mt-2 max-w-[92%] overflow-hidden rounded-well border border-primary/30 bg-white shadow-panel">
      <header className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
        <span className="tile-soft grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-blush text-primary">
          <Icon name="users" size={17} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[14px] font-bold leading-tight text-heading">{draft.title}</p>
          <p className="num text-[12px] text-body">
            Tổng {formatVND(draft.total)} · {members.length + 1} người
          </p>
        </div>
      </header>
      <ul className="num divide-y divide-line px-3">
        {members.map((m, i) => (
          <li key={i} className="flex items-baseline justify-between gap-2 py-2 text-[13.5px]">
            <span className={`truncate font-semibold ${isPlaceholder(m.name) ? 'text-body' : 'text-heading'}`}>{m.name}</span>
            <span className="shrink-0 font-bold text-heading">{formatVND(m.amount)}</span>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-2 py-2 text-[13.5px] text-body">
          <span>Phần của bạn</span>
          <span className="shrink-0 font-semibold">{formatVND(draft.own_share)}</span>
        </li>
      </ul>
      {chips.length > 0 && (
        <div className="border-t border-line px-3 py-2.5">
          <p className="text-[12.5px] font-semibold text-body">{free >= 0 || picked.size > 0 ? 'Chọn người hay chia cùng' : 'Đã điền đủ tên'}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {chips.map((n) => {
              const on = picked.has(n);
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => toggle(n)}
                  disabled={!on && free < 0}
                  aria-pressed={on}
                  className={`min-h-[36px] rounded-full px-3 text-[13px] font-semibold transition-colors disabled:opacity-40 ${on ? 'bg-primary text-white' : 'bg-well text-heading hover:bg-blush hover:text-primary'}`}
                >
                  {on && <Icon name="check" size={13} duo={false} className="mr-1 inline" />}
                  {n}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <footer className="border-t border-line px-3 py-2.5">
        {onOpen ? (
          <button
            onClick={() => onOpen(current)}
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
