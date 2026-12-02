import { useCallback, useEffect, useState } from 'react';
import { formatVND, type DailyReportDay, type DailyReportsResponse } from '@app/shared';
import { api } from '../api';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';

const DAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const dm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const STATUS: Record<DailyReportDay['status'], { label: string; pill: string; tile: string; icon: string }> = {
  kept: { label: 'Trong mức', pill: 'bg-success/[0.14] text-successink', tile: 'bg-mintsoft text-mintink', icon: 'check' },
  no_spend: { label: 'Không chi', pill: 'bg-success/[0.14] text-successink', tile: 'bg-mintsoft text-mintink', icon: 'check' },
  over: { label: 'Vượt mức', pill: 'bg-danger/[0.12] text-dangerink', tile: 'bg-danger/10 text-dangerink', icon: 'flame' },
  no_goal: { label: 'Chưa có ngân sách', pill: 'bg-well text-body', tile: 'bg-well text-body', icon: 'calendar' },
};

/**
 * /reports: Báo cáo từng ngày (Linh góp ý 02/12), thay cho thẻ "Báo cáo hôm qua" trên Thử thách.
 * Mỗi ngày đã qua một dòng: giữ được mức hay không, đã chi so với mức, ví dụ tiền bớt được nếu trả bằng MoMo.
 */
export function Reports() {
  const [data, setData] = useState<DailyReportsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.dailyReports(30));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Báo cáo từng ngày" back="/streak" />
      {!data ? (
        <LoadState error={error} onRetry={() => void load()} what="báo cáo" />
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-10 pt-4">
          <section className="rounded-panel bg-white p-5 shadow-panel" aria-label="Tóm tắt 30 ngày">
            <p className="num text-[15px] font-bold text-heading">
              {data.kept_days}/{data.days.length} ngày chi trong mức
            </p>
            <p className="num mt-0.5 text-[13px] text-body">
              {data.streak > 0 ? `Giữ liền ${data.streak} ngày tính tới hôm qua.` : 'Hôm qua chưa giữ được mức.'} Hôm nay chưa hết ngày nên chưa có báo cáo.
            </p>
          </section>
          {data.days.length === 0 ? (
            <p className="rounded-well bg-white px-4 py-3 text-[14px] text-body shadow-panel">Chưa có ngày nào để báo cáo. Sáng mai quay lại xem nhé.</p>
          ) : (
            <ol className="space-y-2.5" aria-label="Báo cáo các ngày, mới nhất trước">
              {data.days.map((d) => (
                <ReportRow key={d.date} d={d} />
              ))}
            </ol>
          )}
          <p className="text-[12px] leading-snug text-body">Không tính hóa đơn cố định. Tiền bớt được là ví dụ minh hoạ từ ưu đãi mẫu, chưa phải ưu đãi thật.</p>
        </div>
      )}
    </div>
  );
}

function ReportRow({ d }: { d: DailyReportDay }) {
  const s = STATUS[d.status];
  const day = new Date(`${d.date}T00:00:00Z`).getUTCDay();
  return (
    <li className="rounded-panel bg-white p-4 shadow-panel">
      <div className="flex items-center gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${s.tile}`}>
          <Icon name={s.icon} size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="num text-[15px] font-semibold text-heading">
            {DAY_NAMES[day]} {dm(d.date)}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${s.pill}`}>{s.label}</span>
      </div>
      <p className="num mt-2.5 text-[14px] leading-relaxed text-heading">{d.line}</p>
      {d.momo_savings > 0 && (
        <p className="num mt-2 rounded-well bg-blush px-3 py-2 text-[13px] leading-snug text-heading">
          Trả bằng MoMo cho {d.momo_txns} khoản hôm đó có thể bớt <b className="text-primary">{formatVND(d.momo_savings)}</b>.
        </p>
      )}
    </li>
  );
}
