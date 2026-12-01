import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, integer, pgTable, serial, text, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './schema';

/** Chuỗi chung nhóm/cặp, thú nuôi, xu. Xoá user → rời nhóm, mất xu (cascade). */

export const groups = pgTable('groups', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  dailyCap: bigint('daily_cap', { mode: 'number' }).notNull(),
  ownerId: text('owner_id').notNull(),
  inviteCode: varchar('invite_code', { length: 12 }).notNull().unique(),
  inviteExpires: date('invite_expires', { mode: 'string' }).notNull(),
  createdOn: date('created_on', { mode: 'string' }).notNull(),
  petXp: integer('pet_xp').notNull().default(0),
});

export const groupMembers = pgTable(
  'group_members',
  {
    groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    cap: bigint('cap', { mode: 'number' }).notNull(),
    shareAmounts: boolean('share_amounts').notNull().default(false),
    joinedOn: date('joined_on', { mode: 'string' }).notNull(),
  },
  (t) => [uniqueIndex('group_member_user').on(t.userId), index('group_member_group').on(t.groupId)],
);

export const groupDays = pgTable(
  'group_days',
  {
    groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 8 }).notNull(), // kept | broken
  },
  (t) => [uniqueIndex('group_day').on(t.groupId, t.date)],
);

export const groupExceptions = pgTable(
  'group_exceptions',
  {
    id: uuid('id').primaryKey(),
    groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    reasonCode: varchar('reason_code', { length: 10 }).notNull(),
    reasonText: text('reason_text'),
    status: varchar('status', { length: 10 }).notNull(), // pending | approved | rejected
  },
  (t) => [index('group_exception_group_date').on(t.groupId, t.date)],
);

export const groupVotes = pgTable(
  'group_votes',
  {
    exceptionId: uuid('exception_id').notNull().references(() => groupExceptions.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    approve: boolean('approve').notNull(),
  },
  (t) => [uniqueIndex('group_vote').on(t.exceptionId, t.userId)],
);

export const groupNudges = pgTable(
  'group_nudges',
  {
    groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
    fromUser: text('from_user').notNull().references(() => users.id, { onDelete: 'cascade' }),
    toUser: text('to_user').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    seen: boolean('seen').notNull().default(false),
  },
  (t) => [uniqueIndex('group_nudge').on(t.fromUser, t.toUser, t.date)],
);

export const coinLedger = pgTable(
  'coin_ledger',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    kind: varchar('kind', { length: 10 }).notNull(), // earn | gift_in | gift_out | spend
    ref: text('ref').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
  },
  (t) => [index('coin_user').on(t.userId), uniqueIndex('coin_earn_once').on(t.userId, t.ref).where(sql`${t.kind} = 'earn'`)],
);

export const groupPetItems = pgTable(
  'group_pet_items',
  {
    id: serial('id').primaryKey(),
    groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
    itemCode: varchar('item_code', { length: 20 }).notNull(),
    boughtBy: text('bought_by').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
  },
  (t) => [index('pet_item_group').on(t.groupId)],
);
