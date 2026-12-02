import { useEffect, useState } from 'react';
import { formatVND, GROUP_REASON_CODES, GROUP_REASON_LABELS, type GroupReasonCode } from '@app/shared';
import { api } from '../api';
import { FEATURES } from '../app/features';
import { Icon } from './Icon';

export interface GroupGuardInfo {
  cap: number;
  spent: number;
  streak: number;
  exceptionsLeft: number;
  /** Đã có yêu cầu miễn (chưa bị từ chối) cho hôm nay. */
  requested: boolean;
}

/** Hạn mức chung của mình hôm nay; null khi không ở nhóm có từ 2 người hoặc tải lỗi (sheet vẫn dùng bình thường). */
export function useGroupGuard(enabled: boolean, today: string): GroupGuardInfo | null {
  const [info, setInfo] = useState<GroupGuardInfo | null>(null);
  useEffect(() => {
    if (!enabled || !FEATURES.groupStreak) return;
    let alive = true;
    api.group().then(
      (r) => {
        const g = r.group;
        const me = g?.members.find((m) => m.me);
        if (!alive || !g || !me || g.members.length < 2) return;
        const mine = g.exceptions.find((e) => e.member_id === me.id && e.date === today && e.status !== 'rejected');
        setInfo({ cap: me.cap, spent: me.spent_today ?? 0, streak: g.streak, exceptionsLeft: g.exceptions_left_this_week, requested: !!mine });
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [enabled, today]);
  return info;
}

/**
 * Cảnh báo ngay trong sheet khi khoản sắp lưu làm mình vượt hạn mức chung lần đầu trong ngày, kèm lựa chọn gửi nhóm
 * xin miễn cùng lúc. Không chặn việc lưu.
 */
export function GroupGuardNotice({
  g,
  amount,
  ask,
  onAsk,
  reason,
  onReason,
}: {
  g: GroupGuardInfo;
  amount: number;
  ask: boolean;
  onAsk: (v: boolean) => void;
  reason: GroupReasonCode;
  onReason: (r: GroupReasonCode) => void;
}) {
  const after = g.spent + amount;
  const streakText = g.streak > 0 ? `chuỗi chung ${g.streak} ngày sẽ đứt` : 'cả nhóm sẽ không giữ được hôm nay';
  return (
    <div className="mt-3 rounded-well border border-caution/50 bg-goldsoft p-3" role="status">
      <p className="flex items-start gap-2 text-[14px] font-semibold text-goldink">
        <Icon name="users" size={18} className="mt-0.5 shrink-0" />
        <span>
          Khoản này đưa bạn lên <span className="num">{formatVND(after)}</span> / <span className="num">{formatVND(g.cap)}</span> mức chi chung của nhóm. Nếu không được duyệt, {streakText}.
        </span>
      </p>
      {g.requested ? (
        <p className="mt-2 text-[13px] text-goldink">Bạn đã gửi nhóm xin miễn cho hôm nay.</p>
      ) : g.exceptionsLeft === 0 ? (
        <p className="mt-2 text-[13px] text-goldink">Tuần này bạn đã hết lượt xin miễn.</p>
      ) : (
        <>
          <label className="mt-2 flex min-h-[40px] cursor-pointer items-center gap-2 text-[14px] font-semibold text-heading">
            <input type="checkbox" checked={ask} onChange={(e) => onAsk(e.target.checked)} />
            Gửi nhóm xin miễn khi lưu
          </label>
          {ask && (
            <div role="radiogroup" aria-label="Lý do" className="mt-1 flex flex-wrap gap-1.5">
              {GROUP_REASON_CODES.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={reason === c}
                  onClick={() => onReason(c)}
                  className={`min-h-[36px] rounded-full border px-3 text-[13px] font-semibold ${reason === c ? 'border-primary bg-white text-primary' : 'border-gold/60 bg-white/60 text-body hover:border-primary/40'}`}
                >
                  {GROUP_REASON_LABELS[c]}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
