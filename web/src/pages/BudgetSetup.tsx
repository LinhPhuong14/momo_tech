import { useCallback, useEffect, useState } from 'react';
import { formatVND, type BudgetProposalResponse, type BudgetResponse, type BudgetUpsertItem } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { HOME_ROUTE } from '../app/routes';
import { BudgetForm } from '../components/BudgetForm';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { monthSlash, monthVN } from '../demo/time';
import { navigate, useLocation } from '../router';
import { shiftMonth } from '../app/month';
import { periodLabel } from './Dashboard';

/**
 * /budget/setup: US-02: sửa ngân sách tháng này. Lưu xong về Tổng quan kèm toast "Đã lưu ngân sách tháng MM/YYYY".
 * ?next=1: ngân sách kỳ sau, điền sẵn theo đề xuất (số đã chi, các lần tái phân bổ, mức ưu tiên); sửa từng dòng rồi lưu.
 */
export function BudgetSetup() {
  const { dash, refresh, toast, flash } = useApp();
  const { query } = useLocation();
  const next = query.get('next') === '1';
  const [data, setData] = useState<BudgetResponse | null>(null);
  const [proposal, setProposal] = useState<BudgetProposalResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const payday = dash?.period?.payday ?? 1;

  const load = useCallback(async () => {
    setError(null);
    try {
      const cur = await api.budget();
      if (!next) return setData(cur);
      const [b, p] = await Promise.all([api.budget(shiftMonth(cur.month, 1)), api.budgetProposal()]);
      setProposal(p);
      setData(
        p.ready && !b.saved
          ? { ...b, copiedFrom: null, items: b.items.map((i) => ({ ...i, limit: p.items.find((x) => x.key === i.key)?.proposed ?? i.limit })) }
          : b,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }, [next]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(items: BudgetUpsertItem[]) {
    if (!data) return;
    setBusy(true);
    try {
      const r = await api.saveBudget({ month: data.month, items });
      await refresh();
      flash(`Đã lưu ngân sách ${payday === 1 ? `tháng ${monthSlash(r.month)}` : periodLabel(r.month, payday).toLowerCase()}`, 'ok');
      navigate(HOME_ROUTE);
    } catch (e) {
      setBusy(false);
      toast(`Chưa lưu được ngân sách. ${(e as Error).message}`, 'warn');
    }
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={`Ngân sách ${payday === 1 ? `tháng ${monthSlash(data?.month ?? monthVN())}` : periodLabel(data?.month ?? monthVN(), payday).toLowerCase()}`} back={HOME_ROUTE} />
      {data ? (
        <BudgetForm
          key={data.month}
          items={data.items}
          busy={busy}
          submitLabel="Lưu ngân sách"
          onSubmit={(items) => void save(items)}
          onCancel={() => navigate(HOME_ROUTE)}
          intro={next ? <ProposalNote p={proposal} saved={data.saved} /> : data.copiedFrom && <CopiedNote from={data.copiedFrom} />}
        />
      ) : (
        <LoadState error={error} onRetry={() => void load()} what="ngân sách" />
      )}
    </div>
  );
}

/** Lý do từng dòng đề xuất; số liệu do API tính. Đề xuất không thấp hơn mức chi thường, nên tổng có thể cao hơn hiện tại. */
function ProposalNote({ p, saved }: { p: BudgetProposalResponse | null; saved: boolean }) {
  if (saved) return <p className="mb-3 rounded-well bg-well px-3 py-2.5 text-[13px] font-semibold text-heading">Kỳ sau đã có ngân sách. Bạn có thể sửa lại ở đây.</p>;
  if (!p?.ready) return <p className="mb-3 rounded-well bg-well px-3 py-2.5 text-[13px] text-body">Chưa đủ dữ liệu chi tiêu để đề xuất. Đã điền sẵn theo ngân sách hiện tại.</p>;
  const changed = p.items.filter((i) => i.reason);
  return (
    <div className="mb-3 rounded-well border border-mint/60 bg-mintsoft/60 px-3 py-2.5">
      <p className="num text-[13.5px] font-bold text-heading">
        Ví đề xuất dựa trên {p.basedOn.length} kỳ gần nhất: tổng {formatVND(p.totalProposed)}
        {p.totalProposed < p.totalCurrent
          ? `, ít hơn hiện tại ${formatVND(p.totalCurrent - p.totalProposed)} có thể để dành`
          : p.totalProposed > p.totalCurrent
            ? `, nhiều hơn hiện tại ${formatVND(p.totalProposed - p.totalCurrent)} vì bạn đang chi nhiều hơn ngân sách. Muốn giữ tổng cũ thì bớt ở danh mục ưu tiên thấp`
            : ''}
        . Sửa dòng nào cũng được trước khi lưu.
      </p>
      {changed.length > 0 && (
        <ul className="num mt-1.5 space-y-1 text-[12.5px] leading-snug text-mintink">
          {changed.map((i) => (
            <li key={i.key}>
              <span className="font-bold">{i.label}:</span> {i.reason}
            </li>
          ))}
        </ul>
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
