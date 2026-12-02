import { useCallback, useEffect, useState } from 'react';
import type { BudgetResponse, BudgetUpsertItem } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { monthSlash } from '../demo/time';
import { periodLabel } from '../pages/Dashboard';
import { CopiedNote } from '../pages/BudgetSetup';
import { useBackToClose } from '../router';
import { BudgetForm } from './BudgetForm';
import { Icon } from './Icon';
import { LoadState } from './LoadState';

/**
 * Bảng sửa ngân sách tháng này, trượt lên tại chỗ (bước "Chốt ngân sách" của Hành trình, Linh 02/12): sau khi tính thử
 * ở Mô phỏng, người dùng chỉnh từng mục rồi lưu mà không rời màn đang xem. Esc, nút Đóng hay Quay lại đều đóng bảng.
 */
export function BudgetSheet({ onClose, onSaved }: { onClose: () => void; onSaved: (label: string) => void | Promise<void> }) {
  const { dash, toast } = useApp();
  const [data, setData] = useState<BudgetResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const payday = dash?.period?.payday ?? 1;
  const label = (month: string) => (payday === 1 ? `tháng ${monthSlash(month)}` : periodLabel(month, payday).toLowerCase());

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.budget());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  useBackToClose(onClose);

  async function save(items: BudgetUpsertItem[]) {
    if (!data) return;
    setBusy(true);
    try {
      const r = await api.saveBudget({ month: data.month, items });
      await onSaved(label(r.month));
    } catch (e) {
      setBusy(false);
      toast(`Chưa lưu được ngân sách. ${(e as Error).message}`, 'warn');
    }
  }

  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <button aria-label="Đóng" onClick={onClose} className="fade-in absolute inset-0 bg-heading/40" />
      <div role="dialog" aria-modal="true" aria-labelledby="budget-sheet-h" className="sheet-in relative flex h-[90%] flex-col overflow-hidden rounded-t-[24px] bg-canvas">
        <div className="shrink-0 bg-white px-5 pb-3 pt-2">
          <div className="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden />
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 id="budget-sheet-h" className="text-[19px] font-bold tracking-[-0.02em]">
                Chốt ngân sách
              </h2>
              {data && <p className="num text-[13px] text-body">Ngân sách {label(data.month)}</p>}
            </div>
            <button onClick={onClose} aria-label="Đóng" className="grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-well">
              <Icon name="x" size={20} />
            </button>
          </div>
        </div>
        {data ? (
          <BudgetForm
            key={data.month}
            items={data.items}
            busy={busy}
            submitLabel="Lưu ngân sách"
            onSubmit={(items) => void save(items)}
            onCancel={onClose}
            intro={data.copiedFrom ? <CopiedNote from={data.copiedFrom} /> : <p className="mb-3 text-[13px] leading-snug text-body">Đã tính thử ở Mô phỏng? Chỉnh từng mục cho vừa rồi lưu. Ví tính lại mức chi mỗi ngày ngay.</p>}
          />
        ) : (
          <div className="min-h-0 flex-1">
            <LoadState error={error} onRetry={() => void load()} what="ngân sách" />
          </div>
        )}
      </div>
    </div>
  );
}
