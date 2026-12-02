import { useEffect, useState } from 'react';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Link } from '../router';
import { Icon } from './Icon';

/** Đồng bộ mỗi 45 giây khi app đang mở (máy chủ tự giới hạn 30 giây một lần cho mỗi ngân hàng). */
const SYNC_MS = 45_000;

/**
 * Đồng bộ khoản từ ngân hàng liên kết (#14, bản thử): gọi khi mở Tổng quan và định kỳ khi tab đang hiện. Tiền về đã tự
 * khớp với phần nợ chia tiền thì báo một dòng. Lỗi mạng thì im lặng: đây là tính năng phụ, không chặn Tổng quan.
 */
export function useBankFeed() {
  const { toast, refresh } = useApp();
  const [state, setState] = useState<{ enabled: boolean; banks: number; pending: number } | null>(null);
  useEffect(() => {
    // Cờ riêng cho mỗi lần gắn effect: React dev gắn hai lần, cờ dùng chung sẽ chặn lần gọi của lần gắn sau
    let alive = true;
    let busy = false;
    const tick = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const r = await api.bankSync();
        if (!alive) return;
        setState({ enabled: r.enabled, banks: r.banks, pending: r.pending_count });
        const auto = r.matched.filter((m) => m.decision === 'auto' && m.memberName);
        for (const m of auto) toast(`${m.memberName} đã trả phần chia tiền${m.splitTitle ? ` "${m.splitTitle}"` : ''}`, 'ok');
        if (auto.length > 0) void refresh();
      } catch {
        /* bỏ qua: lần sau thử lại */
      } finally {
        busy = false;
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), SYNC_MS);
    const onVis = () => document.visibilityState === 'visible' && void tick();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}

/** Dòng nhắc trên Tổng quan: có khoản chưa phân loại thì mời phân loại; chưa liên kết ngân hàng thì không hiện gì. */
export function BankNotice({ feed }: { feed: ReturnType<typeof useBankFeed> }) {
  if (!feed?.enabled || feed.banks === 0 || feed.pending === 0) return null;
  return (
    <div className="mt-5 px-4">
      <Link
        href="/bank-inbox"
        className="press flex min-h-[56px] items-center gap-3 rounded-panel border border-primary/25 bg-white px-4 py-3 shadow-panel hover:border-primary/50"
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-blush text-primary">
          <Icon name="bank" size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="num block text-[15px] font-bold text-heading">Bạn có {feed.pending} khoản chưa phân loại từ ngân hàng</span>
          <span className="block text-[13px] text-body">Ví đã đoán sẵn mục chi, chạm để xác nhận</span>
        </span>
        <Icon name="chevron-right" size={18} className="shrink-0 text-body" />
      </Link>
    </div>
  );
}

