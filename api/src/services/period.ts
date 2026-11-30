import type { PeriodInfo } from '@app/shared';
import { todayVN, type Cycle } from '../lib/time';

/** Thông tin kỳ cho web: nhãn "10/11 – 09/12" khi ngày lương khác 1. */
export function periodInfo(cycle: Cycle, key: string): PeriodInfo {
  const today = todayVN();
  const start = cycle.start(key);
  const end = cycle.end(key);
  const days = cycle.days(key);
  const current = today >= start && today <= end;
  return {
    key,
    payday: cycle.payday,
    start,
    end,
    days,
    daysLeft: current ? cycle.daysLeft(today) : today < start ? days : 0,
    dayIndex: current ? cycle.dayIndex(today) : today < start ? 0 : days,
  };
}

