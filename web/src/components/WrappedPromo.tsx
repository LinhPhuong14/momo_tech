import { useEffect, useState } from 'react';
import { WRAPPED_PROMO_DAYS, type WrappedResponse } from '@app/shared';
import { api } from '../api';
import { todayVN } from '../demo/time';
import { Link } from '../router';
import { Icon } from './Icon';

const seenKey = (month: string) => `vi.wrapped.seen.${month}`;

/** Thẻ mời xem tổng kết tháng trước, chỉ hiện từ ngày 1 tới ngày WRAPPED_PROMO_DAYS và khi tháng trước đủ dữ liệu. */
export function WrappedPromo() {
  const [data, setData] = useState<WrappedResponse | null>(null);
  const [hidden, setHidden] = useState(false);
  const inWindow = Number(todayVN().slice(8, 10)) <= WRAPPED_PROMO_DAYS;

  useEffect(() => {
    if (!inWindow) return;
    let alive = true;
    api
      .wrapped()
      .then((r) => alive && setData(r))
      .catch(() => undefined); // thẻ phụ: lỗi thì không hiện
    return () => {
      alive = false;
    };
  }, [inWindow]);

  if (!inWindow || !data?.available || hidden || localStorage.getItem(seenKey(data.month)) === '1') return null;
  const m = Number(data.month.slice(5, 7));
  const dismiss = () => {
    localStorage.setItem(seenKey(data.month), '1');
    setHidden(true);
  };

  return (
    <section className="mt-5 px-4" aria-label={`Tổng kết tháng ${m}`}>
      <div className="band rise-in relative flex items-center gap-3 overflow-hidden rounded-panel p-4 text-white shadow-lift">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 text-gold">
          <Icon name="star" size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-bold leading-snug">Tổng kết tháng {m} đã sẵn sàng</p>
          <p className="text-[13px] text-white/80">{data.cards.length} con số của bạn</p>
        </div>
        <Link href={`/wrapped?month=${data.month}`} onClick={dismiss} className="press inline-flex min-h-[44px] shrink-0 items-center rounded-full bg-white px-4 text-[14px] font-bold text-primary">
          Xem
        </Link>
        <button onClick={dismiss} aria-label="Ẩn thẻ tổng kết" className="-mr-2 grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10">
          <Icon name="x" size={18} />
        </button>
      </div>
    </section>
  );
}
