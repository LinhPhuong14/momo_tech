import { txVersion } from '../services/txGuards';
import { Router, type RequestHandler } from 'express';
import { CATEGORY_LABELS, isDefaultCategory, type TimelineSyncResponse, type TimelineTickResponse } from '@app/shared';
import type { Repo } from '../data/types';
import { addDays, cycleOf, todayVN } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { BACKFILL_MAX_DAYS, generateDays, hourVN, isTimelineUser, liveTransaction, POOL_DAYS } from '../services/timeline';

/** Hai lần phát trực tiếp của cùng người dùng cách nhau ít nhất ngần này (chặn bấm dồn hoặc nhiều tab). */
export const TICK_MIN_MS = 8_000;

/**
 * Dòng thời gian cho tài khoản demo (services/timeline.ts).
 * - POST /timeline/sync: bù các ngày đã qua (tối đa BACKFILL_MAX_DAYS ngày gần nhất), an toàn khi gọi trùng.
 * - POST /timeline/tick: thêm một khoản chi cho lúc này; tài khoản thật bị từ chối (403).
 */
export function timelineRouter(repo: Repo, auth: RequestHandler): Router {
  const r = Router();
  const lastTick = new Map<string, number>();

  async function timelineUser(userId: string) {
    const u = await repo.getUser(userId);
    return u !== null && isTimelineUser(u);
  }

  r.post('/timeline/sync', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const none = (enabled: boolean): TimelineSyncResponse => ({ enabled, added: 0, from: null, through: null });
    if (!(await timelineUser(userId))) return res.json(none(false));
    const today = todayVN();
    const through = addDays(today, -1);
    const history = await repo.listTransactions(userId, addDays(today, -(POOL_DAYS + BACKFILL_MAX_DAYS + 31)), today);
    const mark = await repo.advanceTimeline(userId, through);
    if (!mark.advanced) return res.json(none(true));
    // Lần đầu: dữ liệu mẫu đã phủ tới ngày có giao dịch cuối; các lần sau: tiếp từ mốc cũ.
    const lastSeeded = history.filter((t) => t.date < today).reduce((m, t) => (t.date > m ? t.date : m), '');
    let from = mark.prev ? addDays(mark.prev, 1) : lastSeeded ? addDays(lastSeeded, 1) : today;
    if (from < addDays(today, -BACKFILL_MAX_DAYS)) from = addDays(today, -BACKFILL_MAX_DAYS);
    if (from > through) return res.json({ ...none(true), from: null, through });
    const rows = generateDays(
      history.filter((t) => t.date < from),
      from,
      through,
      userId,
    );
    const added = rows.length > 0 ? await repo.addTransactions(rows.map((t) => ({ ...t, userId }))) : 0;
    const body: TimelineSyncResponse = { enabled: true, added, from, through };
    res.json(body);
  });

  r.post('/timeline/tick', auth, async (_req, res) => {
    const userId = userIdOf(res);
    if (!(await timelineUser(userId))) throw new HttpError(403, 'demo_only', 'Dữ liệu chạy trực tiếp chỉ có ở tài khoản demo.');
    const now = Date.now();
    if (now - (lastTick.get(userId) ?? 0) < TICK_MIN_MS) {
      const body: TimelineTickResponse = { transaction: null, message: null };
      return res.json(body);
    }
    lastTick.set(userId, now);
    if (lastTick.size > 10_000) lastTick.clear();
    const today = todayVN();
    const history = await repo.listTransactions(userId, addDays(today, -POOL_DAYS), today);
    const t = liveTransaction(history, today, hourVN(), `${userId}|${now}`);
    if (!t) return res.json({ transaction: null, message: null } satisfies TimelineTickResponse);
    const row = await repo.addTransaction({ ...t, userId });
    const budgets = await repo.listBudgets(userId, cycleOf(await repo.getPayday(userId)).of(today));
    const b = budgets.find((x) => x.key === row.category);
    const label = b?.label ?? (isDefaultCategory(row.category) ? CATEGORY_LABELS[row.category] : row.category);
    const body: TimelineTickResponse = {
      transaction: { id: row.id, amount: row.amount, category: row.category, label, icon: b?.icon ?? 'tag', merchant: row.merchant, date: row.date, description: row.description, version: txVersion(row) },
      message: `Vừa có khoản ${label} ${row.amount.toLocaleString('vi-VN')}đ${row.merchant ? ` ở ${row.merchant}` : ''}.`,
    };
    res.status(201).json(body);
  });

  return r;
}
