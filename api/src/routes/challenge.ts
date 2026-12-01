import { Router, type RequestHandler } from 'express';
import {
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  CHALLENGE_MILESTONES,
  isDefaultCategory,
  type CategoryKey,
  type ChallengeBadgeCode,
  type ChallengeResponse,
  type WeeklyChallenge,
} from '@app/shared';
import type { BudgetRow, ChallengeRow, Repo } from '../data/types';
import { addDays, monthOf, todayVN, weekStartOf } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { challengeReason, dailySpend, HISTORY_WEEKS, rankChallenges, weekDays, type ChallengeCandidate } from '../services/challenge';
import { computeStreak, lookbackDays, lookbackMonths } from '../services/streak';

/**
 * Thử thách tuần: GET tạo lười đề xuất của tuần này và chốt kết quả các tuần đã qua (không có cron). Huy hiệu chỉ trao
 * cho tuần đã kết thúc, nên xoá giao dịch giữa tuần không lách được.
 */
export function challengeRouter(repo: Repo, auth: RequestHandler): Router {
  const r = Router();

  async function load(userId: string) {
    const today = todayVN();
    const ws = weekStartOf(today);
    const rows = await repo.listChallenges(userId);
    const open = rows.filter((c) => c.weekStart < ws && (c.status === 'offered' || c.status === 'active'));
    const from = [addDays(ws, -7 * HISTORY_WEEKS), addDays(today, -lookbackDays()), ...open.map((c) => c.weekStart)].sort()[0]!;
    const months = new Set<string>();
    for (let d = from; d <= addDays(ws, 6); d = addDays(d, 1)) months.add(monthOf(d));
    for (const m of lookbackMonths(today)) months.add(m);
    const monthList = [...months];
    const [txns, override, ...budgetList] = await Promise.all([
      repo.listTransactions(userId, from, today),
      repo.getDailyGoal(userId),
      ...monthList.map((m) => repo.listBudgets(userId, m)),
    ]);
    const budgets: Record<string, BudgetRow[]> = Object.fromEntries(monthList.map((m, i) => [m, budgetList[i] ?? []]));
    return { today, ws, rows, open, txns, override, budgets };
  }

  type Loaded = Awaited<ReturnType<typeof load>>;

  function rank(l: Loaded): ChallengeCandidate[] {
    const profile = computeStreak({ today: l.today, txns: l.txns, budgets: l.budgets, override: l.override }).plan.profile;
    return rankChallenges({ weekStart: l.ws, today: l.today, txns: l.txns, budgets: l.budgets, profile });
  }

  function meta(l: Loaded, key: CategoryKey) {
    for (const m of Object.keys(l.budgets).sort().reverse()) {
      const b = l.budgets[m]!.find((x) => x.key === key);
      if (b) return { label: b.label, icon: b.icon };
    }
    return isDefaultCategory(key) ? { label: CATEGORY_LABELS[key], icon: CATEGORY_ICONS[key] } : { label: 'Danh mục đã xoá', icon: 'tag' };
  }

  function view(l: Loaded, row: ChallengeRow, ranked: ChallengeCandidate[]): WeeklyChallenge {
    const days = weekDays(row.weekStart);
    const daily = dailySpend(l.txns, row.category, row.weekStart).map((v, i) => (days[i]! <= l.today ? v : 0));
    const { label, icon } = meta(l, row.category);
    const cand = ranked.find((c) => c.category === row.category);
    const ended = days[6]! < l.today;
    const spent = daily.reduce((s, v) => s + v, 0);
    // Chi chỉ tăng chứ không giảm: vượt trần giữa tuần là đã thua, báo ngay (lưu chính thức khi tuần kết thúc).
    const status = row.status === 'active' && spent > row.target ? 'lost' : row.status;
    return {
      week_start: row.weekStart,
      week_end: days[6]!,
      category: row.category,
      label,
      icon,
      target: row.target,
      spent,
      daily,
      days_left: ended ? 0 : days.filter((d) => d >= l.today).length,
      status,
      can_swap: row.status === 'offered' && !row.swapped && ranked.some((c) => c.category !== row.category),
      reason: row.weekStart === l.ws && cand ? challengeReason({ ...cand, target: row.target }, label) : `Giữ ${label} trong mức đã chọn cho tới hết Chủ Nhật.`,
    };
  }

  async function respond(userId: string): Promise<ChallengeResponse> {
    const l = await load(userId);

    // Chốt các tuần đã qua.
    for (const c of l.open) {
      const spent = dailySpend(l.txns, c.category, c.weekStart).reduce((s, v) => s + v, 0);
      const status = c.status === 'offered' ? 'skipped' : spent <= c.target ? 'won' : 'lost';
      await repo.saveChallenge({ ...c, status });
      Object.assign(c, { status });
    }

    // Huy hiệu theo số tuần thắng.
    const won = l.rows.filter((c) => c.status === 'won').length;
    const have = await repo.listBadges(userId);
    const justEarned: ChallengeBadgeCode[] = [];
    for (const m of CHALLENGE_MILESTONES) {
      const code: ChallengeBadgeCode = `challenge_${m}`;
      if (won >= m && !have.some((b) => b.code === code) && (await repo.addBadge(userId, code))) justEarned.push(code);
    }
    const badges = (justEarned.length ? await repo.listBadges(userId) : have)
      .filter((b) => /^challenge_\d+$/.test(b.code))
      .map((b) => ({ code: b.code as ChallengeBadgeCode, weeks: Number(b.code.slice(10)), earned_at: b.earnedAt }))
      .sort((a, b) => a.weeks - b.weeks);

    // Đề xuất tuần này (tạo lười).
    const ranked = rank(l);
    let current = l.rows.find((c) => c.weekStart === l.ws) ?? null;
    if (!current && ranked[0]) {
      current = { userId, weekStart: l.ws, category: ranked[0].category, target: ranked[0].target, status: 'offered', swapped: false };
      await repo.saveChallenge(current);
    }

    const last = l.rows.find((c) => c.weekStart === addDays(l.ws, -7));
    return {
      challenge: current ? view(l, current, ranked) : null,
      last_result: last && (last.status === 'won' || last.status === 'lost') ? view(l, last, ranked) : null,
      won_total: won,
      badges,
      just_earned: justEarned,
    };
  }

  /** Đổi trạng thái thử thách tuần này; chỉ hợp lệ khi đang ở `offered`. */
  async function act(userId: string, action: 'accept' | 'swap' | 'skip'): Promise<ChallengeResponse> {
    await respond(userId); // bảo đảm đã có đề xuất và đã chốt tuần cũ
    const ws = weekStartOf(todayVN());
    const row = await repo.getChallenge(userId, ws);
    if (!row) throw new HttpError(404, 'no_challenge', 'Tuần này chưa có thử thách. Hãy đặt hạn mức cho ít nhất một danh mục.');
    if (row.status !== 'offered') throw new HttpError(409, 'challenge_decided', 'Bạn đã chọn cho thử thách tuần này rồi.');
    if (action === 'accept') await repo.saveChallenge({ ...row, status: 'active' });
    else if (action === 'skip') await repo.saveChallenge({ ...row, status: 'skipped' });
    else {
      if (row.swapped) throw new HttpError(409, 'swap_used', 'Mỗi tuần chỉ đổi danh mục được một lần.');
      const next = rank(await load(userId)).find((c) => c.category !== row.category);
      if (!next) throw new HttpError(409, 'no_alternative', 'Chưa có danh mục nào khác có hạn mức để đổi.');
      await repo.saveChallenge({ ...row, category: next.category, target: next.target, swapped: true });
    }
    return respond(userId);
  }

  r.get('/challenge', auth, async (_req, res) => {
    res.json(await respond(userIdOf(res)));
  });
  for (const action of ['accept', 'swap', 'skip'] as const) {
    r.post(`/challenge/${action}`, auth, async (_req, res) => {
      res.json(await act(userIdOf(res), action));
    });
  }

  return r;
}
