import { useState } from 'react';
import { formatVND, type InstallmentDraft } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from './Icon';

const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * Bản nháp trả góp trong chat ("vừa mua điện thoại 6 triệu trả góp 6 tháng", QC vòng 6 W1): trợ lý chỉ soạn, chưa lưu.
 * Bấm Lưu mới gọi POST /api/installments; mỗi kỳ tới hạn được ghi vào Hóa đơn và ngân sách linh hoạt tháng đó giảm tương ứng.
 */
export function InstallmentDraftCard({ draft, onSaved }: { draft: InstallmentDraft; onSaved?: () => void }) {
  const { toast, refresh } = useApp();
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  async function save() {
    setState('saving');
    try {
      await api.installmentCreate({ title: draft.title, total: draft.total, months: draft.months, category: draft.category });
      setState('saved');
      toast(`Đã lưu lịch trả góp ${draft.title}: ${draft.months} kỳ`, 'ok');
      void refresh();
      onSaved?.();
    } catch (e) {
      setState('idle');
      toast((e as Error).message, 'warn');
    }
  }
  return (
    <section aria-label={`Trả góp: ${draft.title}`} className="mt-2 max-w-[92%] overflow-hidden rounded-well border border-primary/30 bg-white shadow-panel">
      <header className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
        <span className="tile-soft grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-blush text-primary">
          <Icon name="calendar" size={17} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[14px] font-bold leading-tight text-heading">{draft.title}</p>
          <p className="num text-[12px] text-body">
            Tổng {formatVND(draft.total)} · trả góp {draft.months} tháng
          </p>
        </div>
      </header>
      <dl className="num divide-y divide-line px-3 text-[13.5px]">
        <div className="flex items-baseline justify-between gap-2 py-2">
          <dt className="text-body">Mỗi kỳ</dt>
          <dd className="font-bold text-heading">{formatVND(draft.per_month)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2 py-2">
          <dt className="text-body">Kỳ đầu</dt>
          <dd className="font-semibold text-heading">{dm(draft.first_due)}</dd>
        </div>
      </dl>
      <footer className="border-t border-line px-3 py-2.5">
        {state === 'saved' ? (
          <p className="flex min-h-[44px] items-center justify-center gap-1.5 text-[14px] font-bold text-successink">
            <Icon name="check" size={16} duo={false} /> Đã lưu lịch trả góp
          </p>
        ) : (
          <button
            onClick={() => void save()}
            disabled={state === 'saving'}
            className="press inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-well bg-primary px-3 text-[14px] font-bold text-white hover:bg-accent disabled:opacity-60"
          >
            {state === 'saving' ? 'Đang lưu…' : 'Lưu lịch trả góp'}
          </button>
        )}
        <p className="mt-1.5 text-center text-[11.5px] leading-snug text-body">Mỗi kỳ tới hạn được ghi vào Hóa đơn, ngân sách linh hoạt tháng đó giảm tương ứng.</p>
      </footer>
    </section>
  );
}
