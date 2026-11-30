import { useEffect, useState } from 'react';
import { formatVND, type SplitReminder } from '@app/shared';
import { api } from '../api';
import { navigate } from '../router';
import { Icon } from './Icon';

/**
 * Nhắc chủ tài khoản ai trong nhóm chưa trả (từ các khoản chia nhóm). Tính khi đọc, không cần cron; lỗi thì ẩn.
 * Chỉ hiện khi có người chưa trả.
 */
export function SplitReminderBanner() {
  const [items, setItems] = useState<SplitReminder[]>([]);
  useEffect(() => {
    let alive = true;
    api
      .splits()
      .then((r) => alive && setItems(r.reminders))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, []);
  if (items.length === 0) return null;
  const total = items.reduce((s, r) => s + r.owed, 0);
  const names = items.slice(0, 3).map((r) => r.name).join(', ') + (items.length > 3 ? '…' : '');
  return (
    <button
      onClick={() => navigate('/splits')}
      className="press mt-3 flex w-full items-center gap-2.5 rounded-well bg-goldsoft px-3 py-2.5 text-left hover:bg-gold/30"
    >
      <Icon name="bell" size={18} className="shrink-0 text-goldink" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-bold text-goldink">
          {items.length} người chưa trả tiền nhóm · {formatVND(total)}
        </span>
        <span className="block truncate text-[12.5px] text-goldink/80">{names}</span>
      </span>
      <Icon name="chevron-right" size={16} className="shrink-0 text-goldink" />
    </button>
  );
}
