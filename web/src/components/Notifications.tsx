import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatVND, isFixedCost, type DailyReportDay } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { reallocationHref } from '../app/links';
import { navigate, useBackToClose } from '../router';
import { Icon } from './Icon';

/**
 * Thông báo trong app (Linh 02/12): chuông trên Tổng quan, số chưa đọc, danh sách mới nhất trước. Mọi thông báo dựng
 * từ số liệu đã có (mục chi sắp hết / vượt, hôm nay quá mức, báo cáo hôm qua, huy hiệu + voucher, voucher sắp hết hạn),
 * không thêm API. Đã đọc lưu trên máy theo từng người dùng; mỗi thông báo có mã ổn định nên không báo lại cái đã xem.
 */
export interface Notice {
  id: string;
  icon: string;
  tone: 'danger' | 'warn' | 'ok' | 'gold' | 'neutral';
  title: string;
  body: string;
  /** Ngày để sắp xếp (YYYY-MM-DD). */
  date: string;
  href: string;
}

const TONE: Record<Notice['tone'], string> = {
  danger: 'bg-danger/10 text-dangerink',
  warn: 'bg-warning/15 text-warnink',
  ok: 'bg-mintsoft text-mintink',
  gold: 'bg-goldsoft text-goldink',
  neutral: 'bg-well text-body',
};

const todayVN = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const addDaysISO = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const seenKey = (userId: string) => `vi.notif.seen.${userId}`;

function readSeen(userId: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(seenKey(userId)) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Danh sách thông báo hiện có và số chưa đọc. */
export function useNotifications() {
  const { user, dash, streak } = useApp();
  const userId = user?.id ?? 'anon';
  const [report, setReport] = useState<DailyReportDay | null>(null);
  const [seen, setSeen] = useState<Set<string>>(() => readSeen(userId));
  useEffect(() => setSeen(readSeen(userId)), [userId]);
  // Báo cáo hôm qua: tải lại khi số liệu đổi (thêm / sửa khoản chi của hôm qua)
  useEffect(() => {
    api.dailyReports(1).then(
      (r) => setReport(r.days[0] ?? null),
      () => setReport(null),
    );
  }, [dash]);

  const items = useMemo<Notice[]>(() => {
    const today = todayVN();
    const out: Notice[] = [];
    for (const c of dash?.categories ?? []) {
      if (c.limit === null || isFixedCost(c.key)) continue;
      if (c.status === 'over')
        out.push({ id: `over:${dash!.month}:${c.key}`, icon: 'trend', tone: 'danger', title: `${c.label} vượt ${formatVND(c.spent - c.limit)}`, body: 'Chạm để xem Ví gợi ý bù phần vượt từ mục còn dư.', date: today, href: reallocationHref(c.key) });
      else if (c.status === 'danger')
        out.push({ id: `near:${dash!.month}:${c.key}`, icon: 'bell', tone: 'warn', title: `${c.label} sắp hết, còn ${formatVND(c.remaining ?? 0)}`, body: 'Đã dùng hơn 90% ngân sách của mục này.', date: today, href: '/dashboard' });
    }
    if (streak?.today_status === 'over' && streak.daily_goal !== null)
      out.push({ id: `dayover:${today}`, icon: 'flame', tone: 'danger', title: `Hôm nay đã quá mức chi ${formatVND(streak.today_spent - streak.daily_goal)}`, body: 'Chuỗi ngày sẽ đếm lại từ ngày mai.', date: today, href: '/streak' });
    if (report)
      out.push({ id: `report:${report.date}`, icon: report.status === 'over' ? 'flame' : 'check', tone: report.status === 'over' ? 'warn' : 'ok', title: 'Báo cáo hôm qua đã có', body: report.line, date: today, href: '/reports' });
    for (const v of streak?.vouchers ?? []) {
      out.push({ id: `voucher:${v.badge}`, icon: 'gift', tone: 'gold', title: `Huy hiệu ${v.days} ngày: nhận voucher giảm ${formatVND(v.value)}`, body: `Mã ${v.code}, dùng tới ${dm(v.expires)}. Ưu đãi minh hoạ.`, date: v.earned_at, href: '/streak' });
      if (!v.expired && v.expires <= addDaysISO(today, 3))
        out.push({ id: `voucherexp:${v.badge}`, icon: 'gift', tone: 'warn', title: `Voucher ${formatVND(v.value)} sắp hết hạn`, body: `Mã ${v.code} dùng tới ${dm(v.expires)}.`, date: today, href: '/streak' });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }, [dash, streak, report]);

  const unread = items.filter((n) => !seen.has(n.id)).length;
  const markAll = useCallback(() => {
    const next = new Set([...seen, ...items.map((n) => n.id)]);
    setSeen(next);
    try {
      // Giữ tối đa 300 mã gần nhất để không phình bộ nhớ
      localStorage.setItem(seenKey(userId), JSON.stringify([...next].slice(-300)));
    } catch {
      /* chế độ riêng tư: bỏ qua */
    }
  }, [items, seen, userId]);
  return { items, unread, seen, markAll };
}

/** Nút chuông kèm số chưa đọc; mở bảng thông báo. */
export function NotificationBell() {
  const n = useNotifications();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={n.unread > 0 ? `Thông báo, ${n.unread} chưa đọc` : 'Thông báo'}
        className="press relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-heading shadow-[0_6px_16px_-8px_rgba(165,0,100,0.35)] hover:bg-white/90"
      >
        <Icon name="bell" size={20} />
        {n.unread > 0 && (
          <span className="num absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[12px] font-bold leading-none text-white ring-2 ring-white" aria-hidden>
            {n.unread > 9 ? '9+' : n.unread}
          </span>
        )}
      </button>
      {open && createPortal(<NotificationSheet {...n} onClose={() => setOpen(false)} />, document.getElementById('sheet-root') ?? document.body)}
    </>
  );
}

function NotificationSheet({ items, seen, markAll, onClose }: ReturnType<typeof useNotifications> & { onClose: () => void }) {
  // Mở bảng là đã xem: đánh dấu đọc hết, nhưng vẫn tô đậm những cái vừa mới tới trong lần mở này
  const [fresh] = useState(() => new Set(items.filter((x) => !seen.has(x.id)).map((x) => x.id)));
  useEffect(() => {
    markAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  useBackToClose(onClose);
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <button aria-label="Đóng" onClick={onClose} className="fade-in absolute inset-0 bg-heading/40" />
      <div role="dialog" aria-modal="true" aria-labelledby="notif-h" className="sheet-in relative flex max-h-[85%] flex-col overflow-hidden rounded-t-[24px] bg-white">
        <div className="shrink-0 px-5 pb-2 pt-2">
          <div className="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden />
          <div className="mt-2 flex items-center justify-between">
            <h2 id="notif-h" className="text-[19px] font-bold tracking-[-0.02em]">
              Thông báo
            </h2>
            <button onClick={onClose} aria-label="Đóng" className="grid h-9 w-9 place-items-center rounded-full hover:bg-well">
              <Icon name="x" size={20} />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {items.length === 0 ? (
            <p className="px-2 py-10 text-center text-[14px] text-body">Chưa có thông báo nào. Ví sẽ báo khi mục chi sắp hết, khi có báo cáo hôm qua hay khi bạn nhận voucher.</p>
          ) : (
            <ul>
              {items.map((x) => (
                <li key={x.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      setTimeout(() => navigate(x.href), 0);
                    }}
                    className={`flex w-full items-start gap-3 rounded-well px-2 py-3 text-left hover:bg-well/70 ${fresh.has(x.id) ? 'bg-blush/40' : ''}`}
                  >
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${TONE[x.tone]}`}>
                      <Icon name={x.icon} size={20} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="num block text-[14.5px] font-semibold leading-snug text-heading">
                        {x.title}
                        {fresh.has(x.id) && <span className="ml-1.5 inline-block h-2 w-2 rounded-full bg-primary align-middle" aria-label="mới" />}
                      </span>
                      <span className="num mt-0.5 block text-[13px] leading-snug text-body">{x.body}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
