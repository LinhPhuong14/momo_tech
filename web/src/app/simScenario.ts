import type { SimPlanned } from '@app/shared';

/**
 * Kịch bản mô phỏng được nhớ trên máy (localStorage), theo kỳ đang xem. Màn khác (vd thử thách tuần) đọc các khoản sắp
 * chi người dùng đã thêm ở màn Mô phỏng để đặt mục tiêu sát thực tế.
 */
export const SCEN_KEY = (target: 'current' | 'next' | string) => `vi.sim.scenario.${target}`;

/** Các khoản sắp chi của kịch bản kỳ này (đã bỏ khoản rơi vào ngày đã qua). */
export function loadPlannedExpenses(today: string, target: 'current' | 'next' = 'current'): SimPlanned[] {
  try {
    const saved = JSON.parse(localStorage.getItem(SCEN_KEY(target)) ?? 'null') as { planned?: (SimPlanned & { id?: number })[] } | null;
    return (saved?.planned ?? []).filter((p) => p.date > today).map(({ id: _id, ...p }) => p);
  } catch {
    return [];
  }
}
