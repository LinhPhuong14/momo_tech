import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { GroupDayStatus, GroupExceptionStatus, GroupReasonCode } from '@app/shared';
import type { CloseDay, ExceptionRow, GroupRepo, GroupRow, GroupSeed, MemberRow, NudgeRow, PetItemRow, VoteRow } from '../data/groupTypes';
import * as s from './schema';

type Db = NodePgDatabase<typeof s>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** GroupRepo trên Postgres. Các thao tác trừ xu khoá dòng user trước khi đọc số dư để không âm khi bấm 2 lần. */
export class PgGroupRepo implements GroupRepo {
  constructor(private db: Db) {}

  async seedGroup(seed: GroupSeed) {
    const xp = seed.days.reduce((s, d) => s + d.xp, 0);
    const earn = seed.days.flatMap((d) =>
      d.coins.filter((c) => c.amount > 0).map((c) => ({ userId: c.userId, delta: c.amount, kind: 'earn', ref: d.day.date, date: d.day.date })),
    );
    const spend = seed.items.map(({ item, price }) => ({ userId: item.boughtBy, delta: -price, kind: 'spend', ref: item.itemCode, date: item.date }));
    await this.db.transaction(async (tx) => {
      await tx.insert(s.groups).values({ ...seed.group, petXp: seed.group.petXp + xp });
      if (seed.members.length) await tx.insert(s.groupMembers).values(seed.members);
      if (seed.days.length) await tx.insert(s.groupDays).values(seed.days.map((d) => d.day));
      if (earn.length + spend.length) await tx.insert(s.coinLedger).values([...earn, ...spend]);
      if (seed.items.length) await tx.insert(s.groupPetItems).values(seed.items.map((i) => i.item));
      if (seed.exceptions.length) await tx.insert(s.groupExceptions).values(seed.exceptions);
      if (seed.votes.length) await tx.insert(s.groupVotes).values(seed.votes);
      if (seed.nudges.length) await tx.insert(s.groupNudges).values(seed.nudges);
    });
  }
  async createGroup(group: GroupRow, owner: MemberRow) {
    await this.db.transaction(async (tx) => {
      await tx.insert(s.groups).values(group);
      await tx.insert(s.groupMembers).values(owner);
    });
  }
  async getGroup(id: string) {
    const [g] = await this.db.select().from(s.groups).where(eq(s.groups.id, id));
    return g ?? null;
  }
  async getGroupByCode(code: string) {
    const [g] = await this.db.select().from(s.groups).where(eq(s.groups.inviteCode, code));
    return g ?? null;
  }
  async updateGroup(id: string, patch: Partial<GroupRow>) {
    if (Object.keys(patch).length) await this.db.update(s.groups).set(patch).where(eq(s.groups.id, id));
  }
  async deleteGroup(id: string) {
    await this.db.delete(s.groups).where(eq(s.groups.id, id));
  }

  async getMembership(userId: string) {
    const [m] = await this.db.select().from(s.groupMembers).where(eq(s.groupMembers.userId, userId));
    return m ?? null;
  }
  async listMembers(groupId: string) {
    return this.db.select().from(s.groupMembers).where(eq(s.groupMembers.groupId, groupId)).orderBy(s.groupMembers.joinedOn);
  }
  async addMember(row: MemberRow, maxMembers: number) {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select id from ${s.groups} where id = ${row.groupId} for update`);
      const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(s.groupMembers).where(eq(s.groupMembers.groupId, row.groupId))) as [{ n: number }];
      if (n >= maxMembers) return false;
      const ins = await tx.insert(s.groupMembers).values(row).onConflictDoNothing().returning({ u: s.groupMembers.userId });
      return ins.length > 0;
    });
  }
  async updateMember(groupId: string, userId: string, patch: Partial<MemberRow>) {
    if (Object.keys(patch).length) await this.db.update(s.groupMembers).set(patch).where(and(eq(s.groupMembers.groupId, groupId), eq(s.groupMembers.userId, userId)));
  }
  async removeMember(groupId: string, userId: string) {
    await this.db.delete(s.groupMembers).where(and(eq(s.groupMembers.groupId, groupId), eq(s.groupMembers.userId, userId)));
  }

  async listDays(groupId: string, limit: number) {
    const rows = await this.db.select().from(s.groupDays).where(eq(s.groupDays.groupId, groupId)).orderBy(desc(s.groupDays.date)).limit(limit);
    return rows.map((r) => ({ ...r, status: r.status as GroupDayStatus }));
  }
  async closeDay(c: CloseDay) {
    return this.db.transaction(async (tx) => {
      const ins = await tx.insert(s.groupDays).values(c.day).onConflictDoNothing().returning({ d: s.groupDays.date });
      if (ins.length === 0) return false;
      if (c.xp) await tx.update(s.groups).set({ petXp: sql`${s.groups.petXp} + ${c.xp}` }).where(eq(s.groups.id, c.day.groupId));
      const earn = c.coins.filter((x) => x.amount > 0).map((x) => ({ userId: x.userId, delta: x.amount, kind: 'earn', ref: c.day.date, date: c.day.date }));
      if (earn.length) await tx.insert(s.coinLedger).values(earn).onConflictDoNothing();
      return true;
    });
  }

  async addException(row: ExceptionRow) {
    await this.db.insert(s.groupExceptions).values(row);
  }
  async getException(id: string) {
    const [e] = await this.db.select().from(s.groupExceptions).where(eq(s.groupExceptions.id, id));
    return e ? toEx(e) : null;
  }
  async listExceptions(groupId: string, from: string) {
    const rows = await this.db
      .select()
      .from(s.groupExceptions)
      .where(and(eq(s.groupExceptions.groupId, groupId), gte(s.groupExceptions.date, from)))
      .orderBy(desc(s.groupExceptions.date));
    return rows.map(toEx);
  }
  async setExceptionStatus(id: string, status: GroupExceptionStatus) {
    await this.db.update(s.groupExceptions).set({ status }).where(eq(s.groupExceptions.id, id));
  }
  async addVote(row: VoteRow) {
    const ins = await this.db.insert(s.groupVotes).values(row).onConflictDoNothing().returning({ u: s.groupVotes.userId });
    return ins.length > 0;
  }
  async listVotes(ids: string[]) {
    if (ids.length === 0) return [];
    return this.db.select().from(s.groupVotes).where(inArray(s.groupVotes.exceptionId, ids));
  }

  async addNudge(row: NudgeRow) {
    const ins = await this.db.insert(s.groupNudges).values(row).onConflictDoNothing().returning({ d: s.groupNudges.date });
    return ins.length > 0;
  }
  async listNudges(groupId: string, date: string) {
    return this.db.select().from(s.groupNudges).where(and(eq(s.groupNudges.groupId, groupId), eq(s.groupNudges.date, date)));
  }
  async markNudgesSeen(groupId: string, toUser: string) {
    await this.db.update(s.groupNudges).set({ seen: true }).where(and(eq(s.groupNudges.groupId, groupId), eq(s.groupNudges.toUser, toUser)));
  }

  async coinBalance(userId: string) {
    return balance(this.db, userId);
  }
  async giftedTo(toUser: string, date: string) {
    const [r] = await this.db
      .select({ n: sql<number>`coalesce(sum(${s.coinLedger.delta}), 0)::int` })
      .from(s.coinLedger)
      .where(and(eq(s.coinLedger.userId, toUser), eq(s.coinLedger.kind, 'gift_in'), eq(s.coinLedger.date, date)));
    return r?.n ?? 0;
  }
  async transferCoins(from: string, to: string, amount: number, date: string) {
    return this.db.transaction(async (tx) => {
      await lockUser(tx, from);
      if ((await balance(tx, from)) < amount) return 'insufficient' as const;
      await tx.insert(s.coinLedger).values([
        { userId: from, delta: -amount, kind: 'gift_out', ref: to, date },
        { userId: to, delta: amount, kind: 'gift_in', ref: from, date },
      ]);
      return 'ok' as const;
    });
  }
  async buyPetItem(item: PetItemRow, price: number, unique: boolean) {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select id from ${s.groups} where id = ${item.groupId} for update`);
      await lockUser(tx, item.boughtBy);
      if (unique) {
        const owned = await tx
          .select({ id: s.groupPetItems.id })
          .from(s.groupPetItems)
          .where(and(eq(s.groupPetItems.groupId, item.groupId), eq(s.groupPetItems.itemCode, item.itemCode)));
        if (owned.length) return 'owned' as const;
      }
      if ((await balance(tx, item.boughtBy)) < price) return 'insufficient' as const;
      await tx.insert(s.coinLedger).values({ userId: item.boughtBy, delta: -price, kind: 'spend', ref: item.itemCode, date: item.date });
      await tx.insert(s.groupPetItems).values(item);
      return 'ok' as const;
    });
  }
  async listPetItems(groupId: string) {
    const rows = await this.db.select().from(s.groupPetItems).where(eq(s.groupPetItems.groupId, groupId));
    return rows.map(({ groupId: g, itemCode, boughtBy, date }) => ({ groupId: g, itemCode, boughtBy, date }));
  }
}

async function lockUser(tx: Tx, userId: string) {
  await tx.execute(sql`select id from ${s.users} where id = ${userId} for update`);
}

async function balance(db: Db | Tx, userId: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`coalesce(sum(${s.coinLedger.delta}), 0)::int` })
    .from(s.coinLedger)
    .where(eq(s.coinLedger.userId, userId));
  return r?.n ?? 0;
}

function toEx(e: typeof s.groupExceptions.$inferSelect): ExceptionRow {
  return { ...e, reasonCode: e.reasonCode as GroupReasonCode, status: e.status as GroupExceptionStatus };
}
