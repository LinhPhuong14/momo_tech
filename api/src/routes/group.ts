import { randomInt, randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  COIN_MAX_GIFT_PER_DAY,
  GROUP_EXCEPTIONS_PER_WEEK,
  GROUP_MAX_MEMBERS,
  GROUP_REASON_CODES,
  PET_SHOP,
  type GroupExceptionView,
  type GroupMemberView,
  type GroupResponse,
} from '@app/shared';
import type { ExceptionRow, GroupRow, MemberRow } from '../data/groupTypes';
import type { Repo } from '../data/types';
import { addDays, todayVN, weekStartOf } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { coinsEarned, dayXp, groupStreak, judgeDay, petMood, petStage, spendByDay, tally, votesNeeded, type MemberDay } from '../services/group';

const INVITE_DAYS = 7;
/** Chốt lười tối đa ngần này ngày mỗi lần đọc (nhóm bỏ trống lâu không làm request chậm). */
const MAX_CLOSE_DAYS = 60;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const Cap = z.number('Vui lòng nhập số tiền hợp lệ.').int('Vui lòng nhập số tiền hợp lệ.').min(10_000, 'Hạn mức ngày tối thiểu 10.000đ').max(100_000_000, 'Vui lòng nhập số tiền hợp lệ.');

const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

/**
 * Chuỗi chung cho nhóm/cặp + thú nuôi + xu. Không cron: ngày đã qua được chốt khi bất kỳ thành viên nào mở nhóm.
 * Riêng tư: thành viên chỉ thấy % hạn mức của nhau; số tiền chỉ hiện khi người đó bật chia sẻ. Lý do xin miễn chỉ
 * thành viên nhóm thấy và không bao giờ gửi cho LLM.
 */
export function groupRouter(repo: Repo, auth: RequestHandler): Router {
  const r = Router();
  const g = repo.groups;

  async function membership(userId: string): Promise<{ group: GroupRow; me: MemberRow }> {
    const me = await g.getMembership(userId);
    const group = me && (await g.getGroup(me.groupId));
    if (!me || !group) throw new HttpError(404, 'no_group', 'Bạn chưa ở nhóm nào.');
    return { group, me };
  }

  async function uniqueCode(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const code = newCode();
      if (!(await g.getGroupByCode(code))) return code;
    }
    throw new HttpError(503, 'code_busy', 'Chưa tạo được mã mời, thử lại nhé.');
  }

  /** Chi tiêu từng thành viên theo ngày, từ `from` tới hôm nay. */
  async function spending(members: MemberRow[], from: string, today: string) {
    const rows = await Promise.all(members.map((m) => repo.listTransactions(m.userId, from, today)));
    return new Map(members.map((m, i) => [m.userId, spendByDay(rows[i] ?? [])]));
  }

  /** Hết hạn các yêu cầu quá cuối ngày hôm sau, rồi chốt các ngày đã qua theo thứ tự cho tới ngày còn mở đầu tiên. */
  async function closeDays(group: GroupRow, members: MemberRow[], today: string) {
    const yesterday = addDays(today, -1);
    const [last] = await g.listDays(group.id, 1);
    let start = last ? addDays(last.date, 1) : group.createdOn;
    if (start < addDays(yesterday, -MAX_CLOSE_DAYS)) start = addDays(yesterday, -MAX_CLOSE_DAYS);

    const exceptions = await g.listExceptions(group.id, addDays(start, -1));
    for (const e of exceptions) {
      if (e.status === 'pending' && addDays(e.date, 1) < today) {
        await g.setExceptionStatus(e.id, 'rejected');
        e.status = 'rejected';
      }
    }
    if (start > yesterday) return;

    const spend = await spending(members, start, today);
    let streak = groupStreak(await g.listDays(group.id, 400));
    for (let d = start; d <= yesterday; d = addDays(d, 1)) {
      const on = members.filter((m) => m.joinedOn <= d);
      const md: MemberDay[] = on.map((m) => {
        const s = spend.get(m.userId)!;
        const mine = exceptions.filter((e) => e.userId === m.userId && e.date === d);
        const ex = mine.find((e) => e.status !== 'rejected') ?? mine[0];
        return { userId: m.userId, cap: m.cap, spent: s.spent.get(d) ?? 0, active: s.active.has(d), exception: ex?.status ?? null };
      });
      const verdict = judgeDay(md, addDays(d, 1) < today);
      if (verdict === 'open') return;
      streak = verdict === 'kept' ? streak + 1 : 0;
      await g.closeDay({
        day: { groupId: group.id, date: d, status: verdict },
        xp: verdict === 'kept' ? dayXp(streak) : 0,
        coins: md.map((m) => ({ userId: m.userId, amount: coinsEarned(m) })),
      });
    }
  }

  async function view(userId: string): Promise<GroupResponse> {
    const coins = await g.coinBalance(userId);
    const me = await g.getMembership(userId);
    const group0 = me && (await g.getGroup(me.groupId));
    if (!me || !group0) return { group: null, coins };
    const today = todayVN();
    const members = await g.listMembers(group0.id);
    await closeDays(group0, members, today);
    const group = (await g.getGroup(group0.id))!;

    const [daysDesc, exceptions, nudges, items, users, spend, myCoins] = await Promise.all([
      g.listDays(group.id, 400),
      g.listExceptions(group.id, addDays(today, -1)),
      g.listNudges(group.id, today),
      g.listPetItems(group.id),
      Promise.all(members.map((m) => repo.getUser(m.userId))),
      spending(members, today, today),
      g.coinBalance(userId),
    ]);
    const nameOf = (id: string) => users.find((u) => u?.id === id)?.name ?? 'Thành viên';
    const votes = await g.listVotes(exceptions.map((e) => e.id));
    const streak = groupStreak(daysDesc);
    // Còn ngày đã qua chưa chốt được (có người vượt mà chưa xin miễn, hoặc miễn trừ đang chờ duyệt).
    const pending = (daysDesc[0]?.date ?? addDays(group.createdOn, -1)) < addDays(today, -1);

    const memberViews: GroupMemberView[] = members.map((m) => {
      const spent = spend.get(m.userId)!.spent.get(today) ?? 0;
      const mine = m.userId === userId;
      return {
        id: m.userId,
        name: nameOf(m.userId),
        me: mine,
        owner: m.userId === group.ownerId,
        cap: m.cap,
        pct_today: m.cap > 0 ? Math.round((spent / m.cap) * 100) : 0,
        spent_today: mine || m.shareAmounts ? spent : null,
        share_amounts: m.shareAmounts,
      };
    });
    const need = votesNeeded(members.length);
    const exViews: GroupExceptionView[] = exceptions.map((e) => {
      const vs = votes.filter((v) => v.exceptionId === e.id);
      const mine = vs.find((v) => v.userId === userId);
      return {
        id: e.id,
        member_id: e.userId,
        member_name: nameOf(e.userId),
        date: e.date,
        reason_code: e.reasonCode,
        reason_text: e.reasonText,
        status: e.status,
        approvals: vs.filter((v) => v.approve).length,
        needed: need,
        my_vote: mine ? mine.approve : null,
        can_vote: e.status === 'pending' && e.userId !== userId && !mine,
        expires_on: addDays(e.date, 1),
      };
    });
    const st = petStage(group.petXp);
    const fedToday = items.some((i) => i.date === today && PET_SHOP.find((p) => p.code === i.itemCode)?.kind === 'food');
    const weekStart = weekStartOf(today);
    const usedThisWeek = (await g.listExceptions(group.id, weekStart)).filter((e) => e.userId === userId).length;

    return {
      coins: myCoins,
      group: {
        id: group.id,
        name: group.name,
        daily_cap: group.dailyCap,
        invite_code: group.inviteCode,
        invite_expires: group.inviteExpires,
        streak,
        pending,
        members: memberViews,
        exceptions: exViews,
        nudges: nudges.filter((n) => n.toUser === userId && !n.seen).map((n) => ({ from_name: nameOf(n.fromUser), date: n.date, text: `${nameOf(n.fromUser)} nhắc bạn giữ hạn mức hôm nay để cả nhóm giữ chuỗi.` })),
        days: daysDesc.slice(0, 14).reverse().map(({ date, status }) => ({ date, status })),
        pet: {
          stage: st.stage,
          stage_label: st.label,
          xp: group.petXp,
          next_xp: st.next,
          mood: petMood(streak, daysDesc[0]?.status === 'broken', fedToday),
          fed_today: fedToday,
          accessories: [...new Set(items.filter((i) => PET_SHOP.find((p) => p.code === i.itemCode)?.kind === 'accessory').map((i) => i.itemCode))],
        },
        nudged_today: nudges.filter((n) => n.fromUser === userId).map((n) => n.toUser),
        exceptions_left_this_week: Math.max(0, GROUP_EXCEPTIONS_PER_WEEK - usedThisWeek),
      },
    };
  }

  r.get('/groups/me', auth, async (_req, res) => {
    res.json(await view(userIdOf(res)));
  });

  r.post('/groups', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ name: z.string().trim().min(1, 'Vui lòng đặt tên nhóm').max(40, 'Tên nhóm tối đa 40 ký tự'), daily_cap: Cap }).parse(req.body);
    if (await g.getMembership(userId)) throw new HttpError(409, 'already_in_group', 'Bạn đang ở một nhóm. Rời nhóm hiện tại trước khi tạo nhóm mới.');
    const today = todayVN();
    const id = randomUUID();
    await g.createGroup(
      { id, name: b.name, dailyCap: b.daily_cap, ownerId: userId, inviteCode: await uniqueCode(), inviteExpires: addDays(today, INVITE_DAYS), createdOn: today, petXp: 0 },
      { groupId: id, userId, cap: b.daily_cap, shareAmounts: false, joinedOn: today },
    );
    res.status(201).json(await view(userId));
  });

  r.post('/groups/join', auth, async (req, res) => {
    const userId = userIdOf(res);
    const { code } = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, 'Mã mời gồm 6 ký tự') }).parse(req.body);
    const group = await g.getGroupByCode(code);
    const today = todayVN();
    if (!group) throw new HttpError(404, 'invalid_code', 'Mã mời không đúng.');
    if (group.inviteExpires < today) throw new HttpError(410, 'code_expired', 'Mã mời đã hết hạn. Nhờ thành viên trong nhóm tạo mã mới.');
    const current = await g.getMembership(userId);
    if (current) throw new HttpError(409, 'already_in_group', current.groupId === group.id ? 'Bạn đã ở trong nhóm này.' : 'Bạn đang ở một nhóm khác. Rời nhóm đó trước nhé.');
    if (!(await g.addMember({ groupId: group.id, userId, cap: group.dailyCap, shareAmounts: false, joinedOn: today }, GROUP_MAX_MEMBERS))) {
      throw new HttpError(409, 'group_full', `Nhóm đã đủ ${GROUP_MAX_MEMBERS} người.`);
    }
    res.json(await view(userId));
  });

  r.patch('/groups/me', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z
      .object({ cap: Cap.optional(), share_amounts: z.boolean().optional(), daily_cap: Cap.optional(), name: z.string().trim().min(1).max(40).optional() })
      .parse(req.body);
    const { group } = await membership(userId);
    if ((b.daily_cap !== undefined || b.name !== undefined) && group.ownerId !== userId) throw new HttpError(403, 'not_owner', 'Chỉ trưởng nhóm đổi được tên và hạn mức chung.');
    const groupCap = b.daily_cap ?? group.dailyCap;
    if (b.daily_cap !== undefined || b.name !== undefined) {
      await g.updateGroup(group.id, { ...(b.daily_cap !== undefined && { dailyCap: b.daily_cap }), ...(b.name !== undefined && { name: b.name }) });
      if (b.daily_cap !== undefined) for (const m of await g.listMembers(group.id)) if (m.cap > b.daily_cap) await g.updateMember(group.id, m.userId, { cap: b.daily_cap });
    }
    if (b.cap !== undefined && b.cap > groupCap) throw new HttpError(400, 'cap_too_high', 'Hạn mức riêng không được cao hơn hạn mức chung của nhóm.');
    await g.updateMember(group.id, userId, { ...(b.cap !== undefined && { cap: b.cap }), ...(b.share_amounts !== undefined && { shareAmounts: b.share_amounts }) });
    res.json(await view(userId));
  });

  r.delete('/groups/me', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const { group } = await membership(userId);
    await g.removeMember(group.id, userId);
    const left = await g.listMembers(group.id);
    if (left.length === 0) await g.deleteGroup(group.id);
    else if (group.ownerId === userId) await g.updateGroup(group.id, { ownerId: left[0]!.userId });
    res.json(await view(userId));
  });

  r.post('/groups/invite', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const { group } = await membership(userId);
    await g.updateGroup(group.id, { inviteCode: await uniqueCode(), inviteExpires: addDays(todayVN(), INVITE_DAYS) });
    res.json(await view(userId));
  });

  r.post('/groups/nudge', auth, async (req, res) => {
    const userId = userIdOf(res);
    const { to } = z.object({ to: z.string().min(1).max(100) }).parse(req.body);
    const { group } = await membership(userId);
    if (to === userId || !(await g.listMembers(group.id)).some((m) => m.userId === to)) throw new HttpError(404, 'not_member', 'Người này không ở trong nhóm.');
    if (!(await g.addNudge({ groupId: group.id, fromUser: userId, toUser: to, date: todayVN(), seen: false }))) {
      throw new HttpError(429, 'nudged', 'Hôm nay bạn đã nhắc người này rồi.');
    }
    res.json(await view(userId));
  });

  r.post('/groups/nudges/seen', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const { group } = await membership(userId);
    await g.markNudgesSeen(group.id, userId);
    res.json(await view(userId));
  });

  r.post('/groups/exceptions', auth, async (req, res) => {
    const userId = userIdOf(res);
    const today = todayVN();
    const b = z
      .object({
        date: z.iso.date('Ngày không hợp lệ').optional(),
        reason_code: z.enum(GROUP_REASON_CODES),
        reason_text: z.string().trim().max(120, 'Lý do tối đa 120 ký tự').optional(),
      })
      .parse(req.body);
    const date = b.date ?? today;
    if (date > today || date < addDays(today, -1)) throw new HttpError(400, 'invalid_date', 'Chỉ xin miễn được cho hôm nay hoặc hôm qua.');
    const { group } = await membership(userId);
    const members = await g.listMembers(group.id);
    if (members.length < 2) throw new HttpError(409, 'alone', 'Nhóm cần ít nhất 2 người để duyệt miễn trừ.');
    const [lastDay] = await g.listDays(group.id, 1);
    if (lastDay && lastDay.date >= date) throw new HttpError(409, 'day_closed', 'Ngày này đã chốt, không xin miễn được nữa.');
    const recent = await g.listExceptions(group.id, weekStartOf(addDays(today, -1)));
    if (recent.some((e) => e.userId === userId && e.date === date && e.status !== 'rejected')) throw new HttpError(409, 'already_requested', 'Bạn đã xin miễn cho ngày này.');
    if (recent.filter((e) => e.userId === userId && weekStartOf(e.date) === weekStartOf(date)).length >= GROUP_EXCEPTIONS_PER_WEEK) {
      throw new HttpError(429, 'weekly_limit', `Mỗi tuần chỉ xin miễn được ${GROUP_EXCEPTIONS_PER_WEEK} lần.`);
    }
    const row: ExceptionRow = { id: randomUUID(), groupId: group.id, userId, date, reasonCode: b.reason_code, reasonText: b.reason_text || null, status: 'pending' };
    await g.addException(row);
    res.status(201).json(await view(userId));
  });

  r.post('/groups/exceptions/:id/vote', auth, async (req, res) => {
    const userId = userIdOf(res);
    const id = z.uuid('Không tìm thấy yêu cầu').parse(req.params.id);
    const { approve } = z.object({ approve: z.boolean() }).parse(req.body);
    const { group } = await membership(userId);
    const e = await g.getException(id);
    if (!e || e.groupId !== group.id) throw new HttpError(404, 'not_found', 'Không tìm thấy yêu cầu.');
    if (e.userId === userId) throw new HttpError(403, 'own_request', 'Không tự duyệt yêu cầu của mình.');
    if (e.status !== 'pending' || addDays(e.date, 1) < todayVN()) throw new HttpError(409, 'closed', 'Yêu cầu này đã kết thúc.');
    if (!(await g.addVote({ exceptionId: id, userId, approve }))) throw new HttpError(409, 'voted', 'Bạn đã bỏ phiếu rồi.');
    const votes = await g.listVotes([id]);
    const out = tally(votes.filter((v) => v.approve).length, votes.filter((v) => !v.approve).length, (await g.listMembers(group.id)).length);
    if (out !== 'pending') await g.setExceptionStatus(id, out);
    res.json(await view(userId));
  });

  r.post('/coins/gift', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ to: z.string().min(1).max(100), amount: z.number().int().min(1, 'Tặng ít nhất 1 xu').max(COIN_MAX_GIFT_PER_DAY) }).parse(req.body);
    const { group } = await membership(userId);
    if (b.to === userId) throw new HttpError(400, 'self', 'Không tự tặng xu cho mình.');
    if (!(await g.listMembers(group.id)).some((m) => m.userId === b.to)) throw new HttpError(403, 'not_member', 'Chỉ tặng xu cho thành viên cùng nhóm.');
    const today = todayVN();
    if ((await g.giftedTo(b.to, today)) + b.amount > COIN_MAX_GIFT_PER_DAY) throw new HttpError(429, 'gift_limit', `Mỗi người nhận tối đa ${COIN_MAX_GIFT_PER_DAY} xu mỗi ngày.`);
    if ((await g.transferCoins(userId, b.to, b.amount, today)) === 'insufficient') throw new HttpError(409, 'insufficient', 'Bạn không đủ xu.');
    res.json(await view(userId));
  });

  r.post('/groups/pet/buy', auth, async (req, res) => {
    const userId = userIdOf(res);
    const { item } = z.object({ item: z.string().min(1).max(20) }).parse(req.body);
    const it = PET_SHOP.find((p) => p.code === item);
    if (!it) throw new HttpError(404, 'no_item', 'Không có món này.');
    const { group } = await membership(userId);
    const out = await g.buyPetItem({ groupId: group.id, itemCode: it.code, boughtBy: userId, date: todayVN() }, it.price, it.kind === 'accessory');
    if (out === 'owned') throw new HttpError(409, 'owned', 'Thú đã có món này rồi.');
    if (out === 'insufficient') throw new HttpError(409, 'insufficient', 'Bạn không đủ xu.');
    res.json(await view(userId));
  });

  return r;
}
