import { COIN_MAX_EARN_PER_DAY, isFixedCost, PET_STAGES, type GroupDayStatus, type PetMood, type PetStage } from '@app/shared';
import type { TransactionRow } from '../data/types';

/**
 * Chuỗi chung: quy tắc thuần, không đụng DB.
 * - Một ngày được GIỮ khi mọi thành viên (đã vào nhóm từ ngày đó) chi linh hoạt ≤ hạn mức của mình, hoặc người vượt có
 *   miễn trừ đã duyệt. Ngày không ai chi vẫn giữ.
 * - Người vượt mà chưa xin miễn: ngày còn MỞ tới hết ngày hôm sau (còn kịp xin). Đã xin và đang chờ: cũng mở. Quá hạn
 *   (cuối ngày hôm sau) mà chưa duyệt thì tính là không duyệt.
 * - Giữ ngày: thú +DAY_XP, chạm mốc chuỗi thì thưởng thêm. Xu chỉ cho người có ít nhất 1 giao dịch ngày đó và chi trong
 *   hạn mức (không ghi chi tiêu thì không có xu), 1 xu mỗi 10.000đ còn dư, tối đa COIN_MAX_EARN_PER_DAY.
 */

export const DAY_XP = 10;
export const MILESTONE_XP: Record<number, number> = { 3: 20, 7: 50, 14: 100, 30: 200 };
export const COIN_UNIT = 10_000;

export interface MemberDay {
  userId: string;
  cap: number;
  spent: number;
  /** Có ít nhất 1 khoản chi (kể cả Hoá đơn) trong ngày. */
  active: boolean;
  /** Trạng thái miễn trừ của người này cho ngày đó, nếu có. */
  exception: 'approved' | 'pending' | 'rejected' | null;
}

export type DayVerdict = GroupDayStatus | 'open';

/** `deadlinePassed`: đã qua cuối ngày hôm sau của ngày này. */
export function judgeDay(members: MemberDay[], deadlinePassed: boolean): DayVerdict {
  let broken = false;
  for (const m of members) {
    if (m.spent <= m.cap || m.exception === 'approved') continue;
    if (!deadlinePassed && m.exception !== 'rejected') return 'open';
    broken = true;
  }
  return broken ? 'broken' : 'kept';
}

export function coinsEarned(m: MemberDay): number {
  if (!m.active || m.spent > m.cap) return 0;
  return Math.min(COIN_MAX_EARN_PER_DAY, Math.floor((m.cap - m.spent) / COIN_UNIT));
}

/** XP của một ngày giữ chuỗi, khi chuỗi vừa đạt `streak` ngày. */
export function dayXp(streak: number): number {
  return DAY_XP + (MILESTONE_XP[streak] ?? 0);
}

/** Chuỗi hiện tại từ danh sách ngày đã chốt (mới → cũ). */
export function groupStreak(daysDesc: { status: GroupDayStatus }[]): number {
  let n = 0;
  for (const d of daysDesc) {
    if (d.status !== 'kept') break;
    n++;
  }
  return n;
}

/** Phiếu đồng ý cần có: nhóm ≤ 3 người thì mọi người còn lại; 4–5 người thì quá bán số người còn lại. */
export function votesNeeded(memberCount: number): number {
  const others = Math.max(0, memberCount - 1);
  return memberCount <= 3 ? others : Math.floor(others / 2) + 1;
}

export function tally(approvals: number, rejections: number, memberCount: number): 'approved' | 'rejected' | 'pending' {
  const others = Math.max(0, memberCount - 1);
  const need = votesNeeded(memberCount);
  if (approvals >= need) return 'approved';
  if (others - rejections < need) return 'rejected';
  return 'pending';
}

export function petStage(xp: number): { stage: PetStage; label: string; next: number | null } {
  let i = 0;
  while (i + 1 < PET_STAGES.length && xp >= PET_STAGES[i + 1]!.xp) i++;
  return { stage: PET_STAGES[i]!.stage, label: PET_STAGES[i]!.label, next: PET_STAGES[i + 1]?.xp ?? null };
}

/** Thú không bao giờ chết: vừa đứt chuỗi thì buồn ngủ, được cho ăn hôm nay hoặc chuỗi ≥ 3 thì vui. */
export function petMood(streak: number, lastBroken: boolean, fedToday: boolean): PetMood {
  if (fedToday || streak >= 3) return 'happy';
  if (streak === 0 && lastBroken) return 'sleepy';
  return 'calm';
}

/** Chi linh hoạt theo ngày của một người (không tính khoản thu và Hoá đơn), và tập ngày có giao dịch. */
export function spendByDay(txns: TransactionRow[]): { spent: Map<string, number>; active: Set<string> } {
  const spent = new Map<string, number>();
  const active = new Set<string>();
  for (const t of txns) {
    if (t.isIncome) continue;
    active.add(t.date);
    if (isFixedCost(t.category)) continue;
    spent.set(t.date, (spent.get(t.date) ?? 0) + t.amount);
  }
  return { spent, active };
}
