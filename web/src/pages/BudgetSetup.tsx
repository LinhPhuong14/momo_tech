import { useCallback, useEffect, useState } from 'react';
import type { BudgetResponse, BudgetUpsertItem } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { HOME_ROUTE } from '../app/routes';
import { BudgetForm } from '../components/BudgetForm';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { monthSlash, monthVN } from '../demo/time';
import { navigate } from '../router';

/** /budget/setup — US-02: sửa ngân sách tháng này. Lưu xong về Tổng quan kèm toast "Đã lưu ngân sách tháng MM/YYYY". */
export function BudgetSetup() {
  const { refresh, toast, flash } = useApp();
  const [data, setData] = useState<BudgetResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.budget());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(items: BudgetUpsertItem[]) {
    if (!data) return;
    setBusy(true);
    try {
      const r = await api.saveBudget({ month: data.month, items });
      await refresh();
      flash(`Đã lưu ngân sách tháng ${monthSlash(r.month)}`, 'ok');
      navigate(HOME_ROUTE);
    } catch (e) {
      setBusy(false);
      toast(`Chưa lưu được ngân sách. ${(e as Error).message}`, 'warn');
    }
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={`Ngân sách tháng ${monthSlash(data?.month ?? monthVN())}`} back={HOME_ROUTE} />
      {data ? (
        <BudgetForm
          key={data.month}
          items={data.items}
          busy={busy}
          submitLabel="Lưu ngân sách"
          onSubmit={(items) => void save(items)}
          onCancel={() => navigate(HOME_ROUTE)}
          intro={data.copiedFrom && <CopiedNote from={data.copiedFrom} />}
        />
      ) : (
        <LoadState error={error} onRetry={() => void load()} what="ngân sách" />
      )}
    </div>
  );
}

export function CopiedNote({ from }: { from: string }) {
  return (
    <p className="mb-3 rounded-well border border-primary/30 bg-blush/50 px-3 py-2.5 text-[13px] font-semibold leading-snug text-heading">
      Đã điền sẵn theo ngân sách tháng {monthSlash(from)}. Kiểm tra lại rồi lưu nhé.
    </p>
  );
}
