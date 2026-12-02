import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { CategoryKey, ChallengeStatus, Priority } from '@app/shared';
import { buildSeed } from '../data/seed';
import { CHAT_SESSION_TTL_MS, EmailTakenError, type ChatSessionRow, type MemoryNoteRow, type AlertEventRow, type BadgeRow, type BankLinkRow, type SplitMemberRow, type SplitRow, type BudgetRow, type ChallengeRow, type DailyGoal, type IdempotencyClaim, type IdempotencyRow, type ReallocationRow, type Repo, type TransactionPatch, type TransactionRow, type UserRow } from '../data/types';
import { todayVN } from '../lib/time';
import { PgBankFeedRepo } from './pgBankFeedRepo';
import { PgInstallmentRepo } from './pgInstallmentRepo';
import { PgFundRepo } from './pgFundRepo';
import { PgGroupRepo } from './pgGroupRepo';
import * as s from './schema';

type Db = NodePgDatabase<typeof s>;

export class PgRepo implements Repo {
  readonly db: Db;
  readonly pool: pg.Pool;
  readonly groups: PgGroupRepo;
  readonly bankFeed: PgBankFeedRepo;
  readonly installments: PgInstallmentRepo;
  readonly funds: PgFundRepo;

  constructor(url: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 5, ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined });
    this.db = drizzle(this.pool, { schema: s });
    this.groups = new PgGroupRepo(this.db);
    this.bankFeed = new PgBankFeedRepo(this.db);
    this.installments = new PgInstallmentRepo(this.db);
    this.funds = new PgFundRepo(this.db);
  }

  async close() {
    await this.pool.end();
  }

  async getUser(id: string): Promise<UserRow | null> {
    const [u] = await this.db.select().from(s.users).where(eq(s.users.id, id));
    return u ? { id: u.id, name: u.name, email: u.email, passwordHash: u.passwordHash, demoTemplate: (u.demoTemplate as UserRow['demoTemplate']) ?? null } : null;
  }

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const [u] = await this.db
      .select()
      .from(s.users)
      .where(and(eq(s.users.email, email), isNull(s.users.demoTemplate)))
      .limit(1);
    return u ? { id: u.id, name: u.name, email: u.email, passwordHash: u.passwordHash, demoTemplate: null } : null;
  }

  async createUser(row: UserRow): Promise<UserRow> {
    try {
      await this.db.insert(s.users).values({ id: row.id, name: row.name, email: row.email, passwordHash: row.passwordHash, demoTemplate: row.demoTemplate });
    } catch (e) {
      // 23505 = unique_violation (users_email_real): đăng ký trùng chạy song song
      const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
      if (code === '23505') throw new EmailTakenError();
      throw e;
    }
    return { ...row };
  }

  async updateUser(id: string, patch: Partial<Pick<UserRow, 'name' | 'passwordHash'>>): Promise<UserRow | null> {
    if (Object.keys(patch).length > 0) await this.db.update(s.users).set(patch).where(eq(s.users.id, id));
    return this.getUser(id);
  }

  async deleteUser(id: string): Promise<void> {
    // Các bảng con khai báo onDelete: cascade với users.id
    await this.db.delete(s.users).where(eq(s.users.id, id));
  }

  async listBudgets(userId: string, month: string): Promise<BudgetRow[]> {
    const rows = await this.db
      .select()
      .from(s.budgetCategories)
      .where(and(eq(s.budgetCategories.userId, userId), eq(s.budgetCategories.month, month)))
      .orderBy(s.budgetCategories.id);
    return rows.map((r) => ({ key: r.key as CategoryKey, label: r.label, icon: r.icon, limit: r.monthlyLimit, priority: r.priority as Priority }));
  }

  async upsertBudgets(userId: string, month: string, items: BudgetRow[]) {
    if (items.length === 0) return;
    await this.db
      .insert(s.budgetCategories)
      .values(items.map((i) => ({ userId, month, key: i.key, label: i.label, icon: i.icon, monthlyLimit: i.limit, priority: i.priority })))
      .onConflictDoUpdate({
        target: [s.budgetCategories.userId, s.budgetCategories.key, s.budgetCategories.month],
        set: {
          label: sql`excluded.label`,
          icon: sql`excluded.icon`,
          monthlyLimit: sql`excluded.monthly_limit`,
          priority: sql`excluded.priority`,
        },
      });
  }

  async adjustLimit(userId: string, month: string, key: CategoryKey, delta: number) {
    const res = await this.db
      .update(s.budgetCategories)
      .set({ monthlyLimit: sql`${s.budgetCategories.monthlyLimit} + ${delta}` })
      .where(and(eq(s.budgetCategories.userId, userId), eq(s.budgetCategories.month, month), eq(s.budgetCategories.key, key)));
    if (res.rowCount === 0) throw new Error(`Không có ngân sách cho ${key} tháng ${month}`);
  }

  async listTransactions(userId: string, from: string, to: string): Promise<TransactionRow[]> {
    const rows = await this.db
      .select()
      .from(s.transactions)
      .where(and(eq(s.transactions.userId, userId), gte(s.transactions.transactionDate, from), lte(s.transactions.transactionDate, to)));
    return rows.map(toTx);
  }

  async addTransaction(row: Omit<TransactionRow, 'id'>): Promise<TransactionRow> {
    const [r] = await this.db
      .insert(s.transactions)
      .values({ userId: row.userId, amount: row.amount, category: row.category, merchant: row.merchant, transactionDate: row.date, description: row.description, isIncome: row.isIncome })
      .returning();
    return { ...row, id: r!.id, createdAt: r!.createdAt };
  }

  async addTransactions(rows: Omit<TransactionRow, 'id'>[]): Promise<number> {
    if (rows.length === 0) return 0;
    // Một câu INSERT nhiều dòng: Postgres ghi tất cả hoặc không dòng nào.
    await this.db.insert(s.transactions).values(
      rows.map((row) => ({ userId: row.userId, amount: row.amount, category: row.category, merchant: row.merchant, transactionDate: row.date, description: row.description, isIncome: row.isIncome })),
    );
    return rows.length;
  }

  async getTransaction(userId: string, id: string): Promise<TransactionRow | null> {
    const [r] = await this.db.select().from(s.transactions).where(and(eq(s.transactions.userId, userId), eq(s.transactions.id, id)));
    return r ? toTx(r) : null;
  }

  async updateTransaction(userId: string, id: string, patch: TransactionPatch): Promise<TransactionRow | null> {
    const { date, ...rest } = patch;
    const set = { ...rest, ...(date !== undefined ? { transactionDate: date } : {}) };
    if (Object.keys(set).length === 0) return this.getTransaction(userId, id);
    const [r] = await this.db
      .update(s.transactions)
      .set(set)
      .where(and(eq(s.transactions.userId, userId), eq(s.transactions.id, id)))
      .returning();
    return r ? toTx(r) : null;
  }

  async deleteTransaction(userId: string, id: string): Promise<boolean> {
    const res = await this.db.delete(s.transactions).where(and(eq(s.transactions.userId, userId), eq(s.transactions.id, id)));
    return (res.rowCount ?? 0) > 0;
  }

  async listAlerts(userId: string, month: string): Promise<AlertEventRow[]> {
    const rows = await this.db.select().from(s.alertEvents).where(and(eq(s.alertEvents.userId, userId), eq(s.alertEvents.month, month)));
    return rows.map((r) => ({
      userId: r.userId,
      month: r.month,
      category: r.category as CategoryKey,
      level: r.level as AlertEventRow['level'],
      limitSnapshot: r.limitSnapshot,
      status: r.status as AlertEventRow['status'],
      createdAt: r.createdAt,
    }));
  }

  async addAlert(row: AlertEventRow) {
    await this.db.insert(s.alertEvents).values({ ...row, createdAt: row.createdAt });
  }

  async setAlertStatus(userId: string, month: string, category: CategoryKey, status: AlertEventRow['status']) {
    await this.db
      .update(s.alertEvents)
      .set({ status })
      .where(and(eq(s.alertEvents.userId, userId), eq(s.alertEvents.month, month), eq(s.alertEvents.category, category), eq(s.alertEvents.status, 'open')));
  }

  async addReallocation(row: Omit<ReallocationRow, 'id'>): Promise<ReallocationRow> {
    const [r] = await this.db.insert(s.reallocationHistory).values(row).returning();
    return { ...row, id: r!.id };
  }

  async deleteReallocation(userId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(s.reallocationHistory)
      .where(and(eq(s.reallocationHistory.userId, userId), eq(s.reallocationHistory.id, id)))
      .returning({ id: s.reallocationHistory.id });
    return rows.length > 0;
  }

  async listReallocations(userId: string, limit: number): Promise<ReallocationRow[]> {
    const rows = await this.db
      .select()
      .from(s.reallocationHistory)
      .where(eq(s.reallocationHistory.userId, userId))
      .orderBy(desc(s.reallocationHistory.appliedAt))
      .limit(limit);
    // Postgres trả "2026-12-01 03:57:29.182+00"; đổi về ISO 8601 giống phản hồi apply (QC vòng 4)
    return rows.map((r) => ({ ...r, appliedAt: new Date(r.appliedAt).toISOString(), fromCategory: r.fromCategory as CategoryKey, toCategory: r.toCategory as CategoryKey }));
  }

  async getDailyGoal(userId: string): Promise<DailyGoal | null> {
    const [u] = await this.db.select({ amount: s.users.dailyGoal, from: s.users.dailyGoalFrom }).from(s.users).where(eq(s.users.id, userId));
    return u?.amount != null && u.from ? { amount: u.amount, from: u.from } : null;
  }

  async setDailyGoal(userId: string, goal: DailyGoal | null) {
    await this.db
      .update(s.users)
      .set({ dailyGoal: goal?.amount ?? null, dailyGoalFrom: goal?.from ?? null })
      .where(eq(s.users.id, userId));
  }

  async getPayday(userId: string): Promise<number> {
    const [u] = await this.db.select({ payday: s.users.payday }).from(s.users).where(eq(s.users.id, userId));
    return u?.payday ?? 1;
  }

  async setPayday(userId: string, payday: number) {
    await this.db.update(s.users).set({ payday }).where(eq(s.users.id, userId));
  }

  async advanceTimeline(userId: string, through: string): Promise<{ advanced: boolean; prev: string | null }> {
    // Khoá dòng user, đọc mốc cũ và dời mốc trong một câu lệnh: hai request cùng lúc chỉ một bên được sinh.
    const r = await this.db.execute<{ prev: string | null }>(sql`
      update users u set timeline_synced = ${through}
      from (select timeline_synced::text as prev from users where id = ${userId} for update) p
      where u.id = ${userId} and (p.prev is null or p.prev < ${through})
      returning p.prev`);
    const rows = (r as unknown as { rows?: { prev: string | null }[] }).rows ?? (r as unknown as { prev: string | null }[]);
    if (rows.length > 0) return { advanced: true, prev: rows[0]!.prev };
    const [u] = await this.db.select({ t: s.users.timelineSynced }).from(s.users).where(eq(s.users.id, userId));
    return { advanced: false, prev: u?.t ?? null };
  }

  async listBadges(userId: string): Promise<BadgeRow[]> {
    const rows = await this.db.select().from(s.badges).where(eq(s.badges.userId, userId)).orderBy(s.badges.earnedAt);
    return rows.map((r) => ({ code: r.code, earnedAt: r.earnedAt }));
  }

  async addBadge(userId: string, code: string): Promise<boolean> {
    const rows = await this.db.insert(s.badges).values({ userId, code }).onConflictDoNothing().returning({ id: s.badges.id });
    return rows.length > 0;
  }

  /** Nạp seed cho 1 user trong 1 transaction (dùng cho seed script, reset, clone). */
  async loadSeed(template: 'demo1' | 'demo2', userId: string): Promise<UserRow> {
    // Bản sao (u_demo1_xxxx) ở giữa kỳ lương; tài khoản mẫu tĩnh giữ lịch tháng
    const seed = buildSeed(template, userId, todayVN(), { midCycle: userId !== `u_${template}` });
    await this.db.transaction(async (tx) => {
      await tx.delete(s.users).where(eq(s.users.id, userId)); // cascade xóa hết dữ liệu con
      await tx.insert(s.users).values({ id: userId, name: seed.user.name, email: seed.user.email, passwordHash: null, demoTemplate: template, payday: seed.payday });
      // Mọi tháng trong một lệnh: mỗi lượt truy vấn tới DB khác vùng tốn ~200 ms.
      const budgetRows = Object.entries(seed.budgets).flatMap(([month, rows]) =>
        rows.map((b) => ({ userId, month, key: b.key, label: b.label, icon: b.icon, monthlyLimit: b.limit, priority: b.priority })),
      );
      if (budgetRows.length > 0) await tx.insert(s.budgetCategories).values(budgetRows);
      if (seed.transactions.length > 0) {
        await tx.insert(s.transactions).values(
          seed.transactions.map((t) => ({ userId, amount: t.amount, category: t.category, merchant: t.merchant, transactionDate: t.date, description: t.description, isIncome: t.isIncome })),
        );
      }
    });
    return seed.user;
  }

  async resetDemo(userId: string) {
    const u = await this.getUser(userId);
    if (!u?.demoTemplate) throw new Error('Chỉ khôi phục được tài khoản demo');
    await this.loadSeed(u.demoTemplate, userId);
  }

  async cloneDemo(template: 'demo1' | 'demo2') {
    return this.loadSeed(template, `u_${template}_${randomUUID().slice(0, 8)}`);
  }

  async getChallenge(userId: string, weekStart: string): Promise<ChallengeRow | null> {
    const [r] = await this.db
      .select()
      .from(s.weeklyChallenges)
      .where(and(eq(s.weeklyChallenges.userId, userId), eq(s.weeklyChallenges.weekStart, weekStart)));
    return r ? toChallenge(r) : null;
  }

  async saveChallenge(row: ChallengeRow): Promise<void> {
    await this.db
      .insert(s.weeklyChallenges)
      .values(row)
      .onConflictDoUpdate({
        target: [s.weeklyChallenges.userId, s.weeklyChallenges.weekStart],
        set: { category: row.category, target: row.target, status: row.status, swapped: row.swapped },
      });
  }

  async listChallenges(userId: string): Promise<ChallengeRow[]> {
    const rows = await this.db.select().from(s.weeklyChallenges).where(eq(s.weeklyChallenges.userId, userId)).orderBy(desc(s.weeklyChallenges.weekStart));
    return rows.map(toChallenge);
  }

  async listBankLinks(userId: string): Promise<BankLinkRow[]> {
    const rows = await this.db.select().from(s.bankLinks).where(eq(s.bankLinks.userId, userId)).orderBy(s.bankLinks.linkedAt);
    return rows.map((r) => ({ id: r.id, userId: r.userId, bankCode: r.bankCode, last4: r.last4, linkedAt: new Date(r.linkedAt).toISOString() }));
  }

  async addBankLink(row: Omit<BankLinkRow, 'id' | 'linkedAt'>): Promise<BankLinkRow> {
    const [r] = await this.db.insert(s.bankLinks).values(row).returning();
    return { id: r!.id, userId: r!.userId, bankCode: r!.bankCode, last4: r!.last4, linkedAt: new Date(r!.linkedAt).toISOString() };
  }

  async deleteBankLink(userId: string, id: string): Promise<boolean> {
    const rows = await this.db.delete(s.bankLinks).where(and(eq(s.bankLinks.userId, userId), eq(s.bankLinks.id, id))).returning({ id: s.bankLinks.id });
    return rows.length > 0;
  }

  async createSplit(row: Omit<SplitRow, 'id' | 'createdAt'>, members: (Pick<SplitMemberRow, 'name' | 'amount' | 'items'> & { external?: boolean | null })[]): Promise<SplitRow> {
    return this.db.transaction(async (tx) => {
      const [r] = await tx.insert(s.splits).values(row).returning();
      if (members.length > 0) await tx.insert(s.splitMembers).values(members.map((m) => ({ splitId: r!.id, name: m.name, amount: m.amount, items: m.items, external: m.external ?? null })));
      return toSplit(r!);
    });
  }

  async listSplits(userId: string) {
    const rows = await this.db.select().from(s.splits).where(eq(s.splits.userId, userId)).orderBy(desc(s.splits.createdAt));
    if (rows.length === 0) return [];
    const members = await this.db
      .select()
      .from(s.splitMembers)
      .where(sql`${s.splitMembers.splitId} in (${sql.join(rows.map((r) => sql`${r.id}`), sql`, `)})`);
    return rows.map((r) => ({ split: toSplit(r), members: members.filter((m) => m.splitId === r.id).map(toSplitMember) }));
  }

  async getSplit(userId: string, id: string) {
    const [r] = await this.db.select().from(s.splits).where(and(eq(s.splits.userId, userId), eq(s.splits.id, id)));
    if (!r) return null;
    const members = await this.db.select().from(s.splitMembers).where(eq(s.splitMembers.splitId, id));
    return { split: toSplit(r), members: members.map(toSplitMember) };
  }

  async updateSplit(userId: string, id: string, patch: Partial<Pick<SplitRow, 'dueDate'>>): Promise<boolean> {
    const rows = await this.db.update(s.splits).set(patch).where(and(eq(s.splits.userId, userId), eq(s.splits.id, id))).returning({ id: s.splits.id });
    return rows.length > 0;
  }

  async updateSplitMember(userId: string, splitId: string, memberId: string, patch: Partial<Pick<SplitMemberRow, 'paid' | 'paidAt' | 'note' | 'external'>>): Promise<boolean> {
    const own = await this.db.select({ id: s.splits.id }).from(s.splits).where(and(eq(s.splits.userId, userId), eq(s.splits.id, splitId)));
    if (own.length === 0) return false;
    const rows = await this.db
      .update(s.splitMembers)
      .set(patch)
      .where(and(eq(s.splitMembers.splitId, splitId), eq(s.splitMembers.id, memberId)))
      .returning({ id: s.splitMembers.id });
    return rows.length > 0;
  }

  async deleteSplit(userId: string, id: string): Promise<boolean> {
    const rows = await this.db.delete(s.splits).where(and(eq(s.splits.userId, userId), eq(s.splits.id, id))).returning({ id: s.splits.id });
    return rows.length > 0;
  }
  async claimIdempotency(row: Pick<IdempotencyRow, 'userId' | 'key' | 'route' | 'requestHash'>): Promise<IdempotencyClaim> {
    // Dọn khoá quá 24 giờ lúc ghi (không có cron); chiếm khoá bằng INSERT ... ON CONFLICT DO NOTHING nên an toàn khi đồng thời
    await this.db.delete(s.idempotencyKeys).where(lte(s.idempotencyKeys.createdAt, sql`now() - interval '24 hours'`));
    const ins = await this.db
      .insert(s.idempotencyKeys)
      .values({ userId: row.userId, key: row.key, route: row.route, requestHash: row.requestHash })
      .onConflictDoNothing()
      .returning({ k: s.idempotencyKeys.key });
    if (ins.length) return { state: 'claimed' };
    const have = await this.getIdempotency(row.userId, row.key);
    return have ? { state: 'existing', row: have } : { state: 'claimed' };
  }

  async getIdempotency(userId: string, key: string): Promise<IdempotencyRow | null> {
    const [r] = await this.db
      .select()
      .from(s.idempotencyKeys)
      .where(and(eq(s.idempotencyKeys.userId, userId), eq(s.idempotencyKeys.key, key)));
    return r ? { userId: r.userId, key: r.key, route: r.route, requestHash: r.requestHash, status: r.status, response: r.response, createdAt: new Date(r.createdAt).toISOString() } : null;
  }

  async completeIdempotency(userId: string, key: string, status: number, response: unknown) {
    await this.db
      .update(s.idempotencyKeys)
      .set({ status, response })
      .where(and(eq(s.idempotencyKeys.userId, userId), eq(s.idempotencyKeys.key, key)));
  }

  async releaseIdempotency(userId: string, key: string) {
    await this.db.delete(s.idempotencyKeys).where(and(eq(s.idempotencyKeys.userId, userId), eq(s.idempotencyKeys.key, key)));
  }

  async getChatSession(userId: string, sessionId: string): Promise<ChatSessionRow | null> {
    const [r] = await this.db
      .select()
      .from(s.chatSessions)
      .where(and(eq(s.chatSessions.userId, userId), eq(s.chatSessions.sessionId, sessionId)));
    if (!r || Date.parse(r.updatedAt) <= Date.now() - CHAT_SESSION_TTL_MS) return null;
    return { userId: r.userId, sessionId: r.sessionId, turns: r.turns, history: (r.history as ChatSessionRow['history']) ?? [], updatedAt: new Date(r.updatedAt).toISOString() };
  }

  async saveChatSession(row: ChatSessionRow): Promise<void> {
    // Dọn phiên quá hạn lúc ghi (không có cron), chạy song song với lệnh ghi để không thêm một lượt chờ DB.
    const cutoff = new Date(Date.now() - CHAT_SESSION_TTL_MS).toISOString();
    await Promise.all([
      this.db.delete(s.chatSessions).where(lte(s.chatSessions.updatedAt, cutoff)),
      this.db
        .insert(s.chatSessions)
        .values({ userId: row.userId, sessionId: row.sessionId, turns: row.turns, history: row.history, updatedAt: row.updatedAt })
        .onConflictDoUpdate({
          target: [s.chatSessions.userId, s.chatSessions.sessionId],
          set: { turns: row.turns, history: row.history, updatedAt: row.updatedAt },
        }),
    ]);
  }

  async listMemoryNotes(userId: string): Promise<MemoryNoteRow[]> {
    const rows = await this.db.select().from(s.memoryNotes).where(eq(s.memoryNotes.userId, userId)).orderBy(s.memoryNotes.createdAt);
    return rows.map((r) => ({ id: r.id, userId: r.userId, text: r.text, createdAt: new Date(r.createdAt).toISOString() }));
  }

  async addMemoryNote(userId: string, text: string): Promise<MemoryNoteRow | null> {
    const [r] = await this.db.insert(s.memoryNotes).values({ userId, text }).onConflictDoNothing().returning();
    return r ? { id: r.id, userId: r.userId, text: r.text, createdAt: new Date(r.createdAt).toISOString() } : null;
  }

  async deleteMemoryNote(userId: string, id: string): Promise<boolean> {
    // id không phải uuid hợp lệ thì Postgres báo lỗi kiểu: coi như không có
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return false;
    const gone = await this.db
      .delete(s.memoryNotes)
      .where(and(eq(s.memoryNotes.userId, userId), eq(s.memoryNotes.id, id)))
      .returning({ id: s.memoryNotes.id });
    return gone.length > 0;
  }

}

function toChallenge(r: typeof s.weeklyChallenges.$inferSelect): ChallengeRow {
  return { userId: r.userId, weekStart: r.weekStart, category: r.category as CategoryKey, target: r.target, status: r.status as ChallengeStatus, swapped: r.swapped };
}

function toTx(r: typeof s.transactions.$inferSelect): TransactionRow {
  return {
    id: r.id,
    userId: r.userId,
    amount: r.amount,
    category: r.category as CategoryKey,
    merchant: r.merchant,
    date: r.transactionDate,
    description: r.description,
    isIncome: r.isIncome,
    createdAt: r.createdAt,
  };
}

function toSplit(r: typeof s.splits.$inferSelect): SplitRow {
  return {
    id: r.id,
    userId: r.userId,
    code: r.code,
    title: r.title,
    total: r.total,
    payeeBank: r.payeeBank,
    payeeAccount: r.payeeAccount,
    payeeName: r.payeeName,
    transactionId: r.transactionId,
    dueDate: r.dueDate ?? null,
    createdAt: new Date(r.createdAt).toISOString(),
  };

}

function toSplitMember(r: typeof s.splitMembers.$inferSelect): SplitMemberRow {
  return { id: r.id, splitId: r.splitId, name: r.name, amount: r.amount, items: r.items, paid: r.paid, paidAt: r.paidAt ? new Date(r.paidAt).toISOString() : null, note: r.note, external: r.external ?? null };
}
