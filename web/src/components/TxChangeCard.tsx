import { useState } from 'react';
import {
  applyTxEdits,
  formatVND,
  isFixedCost,
  txImpact,
  type BudgetAlert,
  type CategoryKey,
  type GroupReasonCode,
  type TxChangeEdit,
  type TxChangeItem,
  type TxChangeProposal,
} from '@app/shared';
import { dayLabel, todayVN } from '../demo/time';
import type { ProposalState } from './BudgetChangeCard';
import { GroupGuardNotice, useGroupGuard } from './GroupGuard';
import { Icon } from './Icon';

interface Props {
  proposal: TxChangeProposal;
  state: ProposalState;
  /** Câu báo khi không làm được (hết hạn, đã lưu rồi, khoản đã đổi ở nơi khác…). */
  note?: string | null;
  /** Thẻ ở tin trả lời cuối: gõ "đồng ý"/"thôi" cũng xác nhận/huỷ được. */
  canReply?: boolean;
  /** Cảnh báo sau khi lưu (chạm 90% / vượt), để mở màn gợi ý bù. */
  alerts?: BudgetAlert[];
  /** `exception`: người dùng chọn gửi nhóm xin miễn cho hôm nay (khoản này làm vượt hạn mức chuỗi chung). */
  onConfirm: (edits: TxChangeEdit[], exception?: GroupReasonCode) => void;
  onCancel: () => void;
  /** Mở màn tái phân bổ cho mục chi vừa vượt; không truyền (demo) thì ẩn nút. */
  onSuggest?: (category: CategoryKey) => void;
  /** Có khi thẻ vừa lưu và còn hoàn tác được (30 phút): hiện nút "Hoàn tác". */
  onUndo?: () => void;
  /** busy: đang hoàn tác; done: đã hoàn tác. */
  undo?: 'busy' | 'done' | null;
}

const TITLE = { add: 'Ghi khoản chi', edit: 'Sửa khoản chi', delete: 'Xoá khoản chi' } as const;
const ICON = { add: 'receipt', edit: 'edit', delete: 'x' } as const;
const DONE = { add: 'Đã lưu, Tổng quan đã cập nhật', edit: 'Đã sửa, Tổng quan đã cập nhật', delete: 'Đã xoá, Tổng quan đã cập nhật' } as const;
const UNDONE = { add: 'Đã hoàn tác, không còn khoản nào được ghi', edit: 'Đã hoàn tác, khoản chi về như cũ', delete: 'Đã hoàn tác, khoản chi đã được khôi phục' } as const;
const field = 'min-h-[32px] max-w-[9.5rem] rounded-full border border-line bg-canvas px-2 text-[12.5px] font-semibold text-heading outline-none focus:border-primary disabled:opacity-60';

/**
 * Thẻ xem trước khoản chi trong chat (ghi mới, sửa, xoá). Mọi số do API và hàm dùng chung (`txImpact`) tính. Với thẻ ghi
 * mới, người dùng đổi mục chi hoặc bỏ dòng ngay trên thẻ; số tiền và ngày giữ như câu đã nói. Chưa ghi gì cho tới khi bấm.
 */
export function TxChangeCard({ proposal: p, state, note, canReply = false, alerts, onConfirm, onCancel, onSuggest, onUndo, undo = null }: Props) {
  const [edits, setEdits] = useState<TxChangeEdit[]>([]);
  const open = state === 'pending' || state === 'applying';
  const editable = p.kind === 'add' && open;
  const today = todayVN();
  const edit = (index: number, patch: Omit<TxChangeEdit, 'index'>) =>
    setEdits((xs) => [...xs.filter((x) => x.index !== index), { ...xs.find((x) => x.index === index), ...patch, index }]);
  const kept = p.kind === 'add' ? applyTxEdits(p.items, edits, p.categories) : p.items;
  const removed = p.kind === 'add' ? [] : p.items;
  const added = p.kind === 'add' ? kept : p.kind === 'edit' ? [p.after!] : [];
  const impact = txImpact(p.categories, removed, added).filter((i) => i.limit !== null);
  const total = kept.reduce((s, i) => s + i.amount, 0);
  const undone = state === 'applied' && undo === 'done';
  const over = undone ? undefined : (alerts ?? []).find((a) => a.level === 'over');
  const confirmLabel = p.kind === 'add' ? `Lưu ${kept.length > 1 ? `${kept.length} khoản` : ''}`.trim() : p.kind === 'edit' ? 'Xác nhận' : 'Xoá khoản';
  // Chuỗi chung: như sheet thêm khoản chi, báo khi thẻ này làm mình vượt hạn mức nhóm lần đầu trong ngày (không tính Hoá
  // đơn, chỉ khoản của hôm nay) và cho gửi nhóm xin miễn cùng lúc bấm Lưu. Không chặn việc lưu.
  const guard = useGroupGuard(open && p.kind !== 'delete', today);
  const [askEx, setAskEx] = useState(false);
  const [exReason, setExReason] = useState<GroupReasonCode>('treat');
  const flex = (xs: TxChangeItem[]) => xs.filter((i) => i.date === today && !isFixedCost(i.category)).reduce((s, i) => s + i.amount, 0);
  const todayDelta = flex(added) - flex(removed);
  const crossing = !!guard && open && todayDelta > 0 && guard.spent <= guard.cap && guard.spent + todayDelta > guard.cap;
  const exception = crossing && askEx && !guard!.requested && guard!.exceptionsLeft > 0 ? exReason : undefined;

  return (
    <section
      aria-label={TITLE[p.kind]}
      className={`mt-2 max-w-[92%] overflow-hidden rounded-well border bg-white shadow-panel transition-opacity ${
        state === 'cancelled' || state === 'expired' ? 'border-line opacity-75' : open ? 'border-primary/30' : 'border-line'
      }`}
    >
      <header className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
        <span className={`tile-soft grid h-8 w-8 shrink-0 place-items-center rounded-[10px] ${p.kind === 'delete' ? 'bg-danger/10 text-dangerink' : 'bg-blush text-primary'}`}>
          <Icon name={ICON[p.kind]} size={17} />
        </span>
        <div className="min-w-0">
          <p className="text-[14px] font-bold leading-tight text-heading">{TITLE[p.kind]}</p>
          <p className="text-[12px] text-body">{open ? 'chờ bạn xác nhận' : undone ? 'đã hoàn tác' : state === 'applied' ? (p.kind === 'add' ? 'đã lưu' : p.kind === 'edit' ? 'đã sửa' : 'đã xoá') : 'không áp dụng'}</p>
        </div>
      </header>

      <ul className="divide-y divide-line px-3">
        {p.items.map((it, i) => {
          const e = edits.find((x) => x.index === i);
          const skipped = !!e?.skip;
          const shown = e?.category ? (applyTxEdits([it], [{ index: 0, category: e.category }], p.categories)[0] ?? it) : it;
          return (
            <li key={i} className={`flex gap-2.5 py-2.5 ${skipped ? 'opacity-50' : ''}`}>
              <span className="tile-soft mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-well text-heading">
                <Icon name={p.categories.find((c) => c.key === shown.category)?.icon ?? 'tag'} size={16} />
              </span>
              <div className="num min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className={`truncate text-[14px] font-semibold text-heading ${skipped || (p.kind === 'delete' && state === 'applied' && !undone) ? 'line-through decoration-body/50' : ''}`}>{it.description}</p>
                  <Amount kind={p.kind} item={it} after={p.after} />
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[12px] text-body">
                  <span className="shrink-0">{dayLabel(it.date, today)}</span>
                  <span aria-hidden>·</span>
                  {editable && !skipped ? (
                    <select
                      aria-label={`Mục chi của ${it.description}`}
                      value={shown.category}
                      disabled={state === 'applying'}
                      onChange={(ev) => edit(i, { category: ev.target.value as CategoryKey })}
                      className={`${field} min-w-0 flex-1`}
                    >
                      {p.categories.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  ) : p.kind === 'edit' && p.after && p.after.category !== it.category ? (
                    <span className="truncate">
                      <span className="line-through decoration-body/50">{it.label}</span> → <span className="font-semibold text-heading">{p.after.label}</span>
                    </span>
                  ) : (
                    <span className="truncate">{shown.label}</span>
                  )}
                  {editable && p.items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => edit(i, { skip: !skipped })}
                      disabled={state === 'applying'}
                      aria-label={skipped ? `Giữ lại ${it.description}` : `Bỏ ${it.description}, không lưu dòng này`}
                      title={skipped ? 'Giữ lại' : 'Bỏ dòng này'}
                      className="press ml-auto grid h-8 w-8 shrink-0 place-items-center rounded-full text-body hover:bg-well hover:text-heading"
                    >
                      <Icon name={skipped ? 'refresh' : 'x'} size={14} duo={false} />
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {!undone && (impact.length > 0 || (p.kind === 'add' && p.items.length > 1)) && (
        <div className="num space-y-0.5 border-t border-line bg-well/60 px-3 py-2 text-[12.5px] text-body">
          {p.kind === 'add' && p.items.length > 1 && (
            <p className="flex items-baseline justify-between gap-2">
              <span>Tổng</span>
              <span className="font-bold text-heading">{formatVND(total)}</span>
            </p>
          )}
          {impact.map((i) => (
            <p key={i.key} className="flex items-baseline justify-between gap-2">
              <span>
                {i.label} {state === 'applied' ? 'giờ' : `sau khi ${p.kind === 'add' ? 'lưu' : p.kind === 'edit' ? 'sửa' : 'xoá'}`}
              </span>
              {i.remainingAfter! < 0 ? (
                <span className="font-bold text-dangerink">vượt {formatVND(-i.remainingAfter!)}</span>
              ) : (
                <span>
                  còn <span className="font-bold text-heading">{formatVND(i.remainingAfter!)}</span>
                  {p.days_left > 1 && i.remainingAfter! > 0 ? ` · ~${formatVND(Math.floor(i.remainingAfter! / p.days_left / 1000) * 1000)}/ngày` : ''}
                </span>
              )}
            </p>
          ))}
        </div>
      )}

      {p.notes.length > 0 && open && <p className="border-t border-line px-3 py-2 text-[12px] text-body">{p.notes.join(' ')}</p>}

      {crossing && (
        <div className="px-3 pb-1">
          <GroupGuardNotice g={guard!} amount={todayDelta} ask={askEx} onAsk={setAskEx} reason={exReason} onReason={setExReason} />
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
              onClick={() => onConfirm(edits, exception)}
              disabled={state === 'applying' || kept.length === 0}
              aria-busy={state === 'applying'}
              className={`press inline-flex min-h-[44px] flex-[1.4] items-center justify-center gap-1.5 rounded-well px-3 text-[14px] font-bold text-white disabled:opacity-60 ${
                p.kind === 'delete' ? 'bg-danger hover:opacity-90' : 'bg-primary hover:bg-accent'
              }`}
            >
              {state === 'applying' ? (
                'Đang lưu…'
              ) : (
                <>
                  <Icon name={p.kind === 'delete' ? 'x' : 'check'} size={16} duo={false} /> {confirmLabel}
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              role="status"
              className={`flex items-center gap-1.5 text-[13px] font-semibold ${undone ? 'text-body' : state === 'applied' ? 'text-successink' : state === 'expired' ? 'text-warnink' : 'text-body'}`}
            >
              <Icon name={undone ? 'refresh' : state === 'applied' ? 'check' : 'x'} size={15} duo={false} />
              {undone
                ? UNDONE[p.kind]
                : state === 'applied'
                  ? DONE[p.kind]
                  : state === 'cancelled'
                    ? p.kind === 'add'
                      ? 'Đã huỷ, chưa ghi gì'
                      : 'Đã huỷ, khoản chi giữ nguyên'
                    : (note ?? 'Thẻ đã hết hạn')}
            </p>
            {state === 'applied' && !undone && onUndo && (
              <button
                onClick={onUndo}
                disabled={undo === 'busy'}
                aria-busy={undo === 'busy'}
                className="press inline-flex min-h-[36px] items-center gap-1 rounded-full border border-line bg-white px-3 text-[13px] font-bold text-heading hover:bg-well disabled:opacity-60"
              >
                <Icon name="refresh" size={14} duo={false} /> {undo === 'busy' ? 'Đang hoàn tác…' : 'Hoàn tác'}
              </button>
            )}
            {state === 'applied' && over && onSuggest && (
              <button
                onClick={() => onSuggest(over.category)}
                className="press inline-flex min-h-[36px] items-center gap-1 rounded-full bg-blush px-3 text-[13px] font-bold text-primary hover:bg-primary hover:text-white"
              >
                <Icon name="transfer" size={14} duo={false} /> Xem gợi ý bù
              </button>
            )}
          </div>
        )}
        {open && canReply && <p className="mt-1.5 text-center text-[12px] text-body">Hoặc trả lời "đồng ý" / "thôi"</p>}
      </footer>
    </section>
  );
}

function Amount({ kind, item, after }: { kind: TxChangeProposal['kind']; item: TxChangeItem; after: TxChangeItem | null }) {
  if (kind === 'edit' && after && after.amount !== item.amount) {
    return (
      <span className="shrink-0 text-[13px] text-body">
        <span className="line-through decoration-body/50">{formatVND(item.amount)}</span>
        <span aria-hidden> → </span>
        <span className="sr-only"> thành </span>
        <span className="text-[14px] font-bold text-heading">{formatVND(after.amount)}</span>
      </span>
    );
  }
  return <span className="shrink-0 text-[14px] font-bold text-heading">{formatVND(item.amount)}</span>;
}
