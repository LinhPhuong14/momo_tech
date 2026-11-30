import { useEffect, useState } from 'react';
import type { GroupResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Link } from '../router';
import { GroupPet } from './GroupPet';
import { Icon } from './Icon';

/**
 * Lối vào Chuỗi chung. Có nhóm: thú, chuỗi và việc cần làm (phiếu chờ mình duyệt, lời nhắc). Chưa có nhóm: chỉ hiện khi
 * `invite` (màn Streak), để Tổng quan không bị thêm một thẻ quảng cáo.
 */
export function GroupCard({ invite = false, className = '' }: { invite?: boolean; className?: string }) {
  const { dash } = useApp();
  const [data, setData] = useState<GroupResponse | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .group()
      .then((r) => alive && setData(r))
      .catch(() => undefined); // thẻ phụ: lỗi thì không hiện
    return () => {
      alive = false;
    };
  }, [dash]);

  if (!data) return null;
  const g = data.group;
  if (!g) {
    if (!invite) return null;
    return (
      <Link href="/group" className={`press rise-in flex items-center gap-3 rounded-panel border border-line bg-white p-4 shadow-panel hover:border-primary/40 ${className}`}>
        <span className="tile-soft grid h-14 w-14 shrink-0 place-items-center rounded-full bg-mintsoft">
          <GroupPet stage="egg" mood="calm" size={44} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">Giữ chuỗi cùng bạn bè</span>
          <span className="block text-[13px] leading-snug text-body">Cả nhóm cùng hạn mức ngày, cùng nuôi một chú thú.</span>
        </span>
        <Icon name="chevron-right" size={20} className="shrink-0 text-body" />
      </Link>
    );
  }

  const toVote = g.exceptions.filter((e) => e.can_vote).length;
  const todo = toVote ? `${toVote} yêu cầu chờ bạn duyệt` : g.nudges.length ? g.nudges[0]!.text : null;
  const others = g.members.filter((m) => !m.me);
  const status = others.length ? others.map((m) => `${m.name.split(' ').at(-1)} ${m.pct_today}%`).join(' · ') : 'Gửi mã mời để có bạn đồng hành';

  return (
    <Link href="/group" className={`press rise-in flex items-center gap-3 rounded-panel border border-line bg-white p-3 pr-4 shadow-panel hover:border-primary/40 ${className}`} aria-label={`Chuỗi chung ${g.name}: ${g.streak} ngày`}>
      <span className="tile-soft grid h-16 w-16 shrink-0 place-items-center rounded-full bg-mintsoft">
        <GroupPet stage={g.pet.stage} mood={g.pet.mood} accessories={g.pet.accessories} size={56} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="num text-[18px] font-extrabold">{g.streak}</span>
          <span className="truncate text-[14px] font-bold">ngày chung · {g.name}</span>
        </span>
        <span className="num block truncate text-[13px] text-body">Hôm nay: {status}</span>
        {todo && <span className="mt-0.5 block truncate text-[13px] font-semibold text-primary">{todo}</span>}
      </span>
      <Icon name="chevron-right" size={20} className="shrink-0 text-body" />
    </Link>
  );
}
