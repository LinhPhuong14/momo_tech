import { MemoryBankFeedRepo } from './memoryBankFeedRepo';
import { MemoryInstallmentRepo } from './memoryInstallmentRepo';
import { MemoryFundRepo } from './memoryFundRepo';
import { randomUUID } from 'node:crypto';
import type { CategoryKey } from '@app/shared';
import { todayVN } from '../lib/time';
import { MemoryGroupRepo } from './memoryGroupRepo';
import { buildSeed } from './seed';
import { CHAT_SESSION_TTL_MS, EmailTakenError, type AlertEventRow, type BadgeRow, type BankLinkRow, type SplitMemberRow, type SplitRow, type BudgetRow, type ChallengeRow, type DailyGoal, type ChatSessionRow, type IdempotencyClaim, type IdempotencyRow, type MemoryNoteRow, type ReallocationRow, type Repo, type TransactionPatch, type TransactionRow, type UserRow } from './types';

/** Repo trong RAM: dev, test, và fallback khi chưa có Postgres. Mất dữ liệu khi restart. */
export class MemoryRepo implements Repo {
  private users = new Map<string, UserRow>();
  private budgets = new Map<string, BudgetRow[]>(); // `${userId}|${month}`
  private txns: TransactionRow[] = [];
  private alerts: AlertEventRow[] = [];
  private reallocs: ReallocationRow[] = [];
  private goals = new Map<string, DailyGoal>();
  private badges = new Map<string, BadgeRow[]>();
  private paydays = new Map<string, number>();
  private challenges = new Map<string, ChallengeRow[]>();
  private bankLinks: BankLinkRow[] = [];
  private splits: SplitRow[] = [];
  private splitMembers: SplitMemberRow[] = [];
  private idem = new Map<string, IdempotencyRow>(); // `${userId}|${key}`
  private chatSessions = new Map<string, ChatSessionRow>(); // `${userId}|${sessionId}`
  private notes: MemoryNoteRow[] = [];
  readonly groups = new MemoryGroupRepo();
  readonly bankFeed = new MemoryBankFeedRepo();
  readonly installments = new MemoryInstallmentRepo();
  readonly funds = new MemoryFundRepo();

  constructor(seedDemo = true) {
    if (seedDemo) {
      this.loadSeed('demo1', 'u_demo1');
      this.loadSeed('demo2', 'u_demo2');
    }
  }

  private loadSeed(template: 'demo1' | 'demo2', userId: string): UserRow {
    // Bản sao (u_demo1_xxxx) ở giữa kỳ lương; tài khoản mẫu tĩnh giữ lịch tháng
    const seed = buildSeed(template, userId, todayVN(), { midCycle: userId !== `u_${template}` });
    this.users.set(userId, seed.user);
    if (seed.payday === 1) this.paydays.delete(userId);
    else this.paydays.set(userId, seed.payday);
    for (const [month, rows] of Object.entries(seed.budgets)) {
      this.budgets.set(`${userId}|${month}`, rows.map((r) => ({ ...r })));
    }
    for (const t of seed.transactions) this.txns.push({ ...t, id: randomUUID(), userId });
    return seed.user;
  }

  private wipe(userId: string): void {
    for (const k of [...this.budgets.keys()]) if (k.startsWith(`${userId}|`)) this.budgets.delete(k);
    this.txns = this.txns.filter((t) => t.userId !== userId);
    this.alerts = this.alerts.filter((a) => a.userId !== userId);
    this.reallocs = this.reallocs.filter((r) => r.userId !== userId);
    this.goals.delete(userId);
    this.badges.delete(userId);
    this.paydays.delete(userId);
    this.challenges.delete(userId);
    this.bankLinks = this.bankLinks.filter((b) => b.userId !== userId);
    const gone = new Set(this.splits.filter((x) => x.userId === userId).map((x) => x.id));
    this.splits = this.splits.filter((x) => x.userId !== userId);
    this.splitMembers = this.splitMembers.filter((m) => !gone.has(m.splitId));
    for (const k of [...this.chatSessions.keys()]) if (k.startsWith(`${userId}|`)) this.chatSessions.delete(k);
    this.notes = this.notes.filter((n) => n.userId !== userId);
  }

  async getUser(id: string) {
    return this.users.get(id) ?? null;
  }

  async findUserByEmail(email: string) {
    for (const u of this.users.values()) if (u.demoTemplate === null && u.email === email) return { ...u };
    return null;
  }

  async createUser(row: UserRow) {
    if (await this.findUserByEmail(row.email)) throw new EmailTakenError();
    this.users.set(row.id, { ...row });
    return { ...row };
  }

  async updateUser(id: string, patch: Partial<Pick<UserRow, 'name' | 'passwordHash'>>) {
    const u = this.users.get(id);
    if (!u) return null;
    Object.assign(u, patch);
    return { ...u };
  }

  async deleteUser(id: string) {
    this.groups.wipeUser(id);
    this.bankFeed.wipeUser(id);
    this.installments.wipeUser(id);
    this.funds.wipeUser(id);
    this.wipe(id);
    this.users.delete(id);
  }

  async listBudgets(userId: string, month: string) {
    return (this.budgets.get(`${userId}|${month}`) ?? []).map((b) => ({ ...b }));
  }

  async upsertBudgets(userId: string, month: string, items: BudgetRow[]) {
    const cur = this.budgets.get(`${userId}|${month}`) ?? [];
    for (const item of items) {
      const i = cur.findIndex((c) => c.key === item.key);
      if (i >= 0) cur[i] = { ...item };
      else cur.push({ ...item });
    }
    this.budgets.set(`${userId}|${month}`, cur);
  }

  async adjustLimit(userId: string, month: string, key: CategoryKey, delta: number) {
    const cur = this.budgets.get(`${userId}|${month}`) ?? [];
    const b = cur.find((c) => c.key === key);
    if (!b || b.limit === null) throw new Error(`Không có ngân sách cho ${key} tháng ${month}`);
    b.limit += delta;
  }

  async listTransactions(userId: string, from: string, to: string) {
    return this.txns.filter((t) => t.userId === userId && t.date >= from && t.date <= to).map((t) => ({ ...t }));
  }

  async addTransaction(row: Omit<TransactionRow, 'id'>) {
    const t = { ...row, id: randomUUID(), createdAt: new Date().toISOString() };
    this.txns.push(t);
    return { ...t };
  }

  async addTransactions(rows: Omit<TransactionRow, 'id'>[]) {
    const createdAt = new Date().toISOString();
    this.txns.push(...rows.map((r) => ({ ...r, id: randomUUID(), createdAt })));
    return rows.length;
  }

  async getTransaction(userId: string, id: string) {
    const t = this.txns.find((x) => x.id === id && x.userId === userId);
    return t ? { ...t } : null;
  }

  async updateTransaction(userId: string, id: string, patch: TransactionPatch) {
    const t = this.txns.find((x) => x.id === id && x.userId === userId);
    if (!t) return null;
    Object.assign(t, patch);
    return { ...t };
  }

  async deleteTransaction(userId: string, id: string) {
    const i = this.txns.findIndex((x) => x.id === id && x.userId === userId);
    if (i < 0) return false;
    this.txns.splice(i, 1);
    return true;
  }

  async listAlerts(userId: string, month: string) {
    return this.alerts.filter((a) => a.userId === userId && a.month === month).map((a) => ({ ...a }));
  }

  async addAlert(row: AlertEventRow) {
    this.alerts.push({ ...row });
  }

  async setAlertStatus(userId: string, month: string, category: CategoryKey, status: AlertEventRow['status']) {
    for (const a of this.alerts) {
      if (a.userId === userId && a.month === month && a.category === category && a.status === 'open') a.status = status;
    }
  }

  async addReallocation(row: Omit<ReallocationRow, 'id'>) {
    const r = { ...row, id: randomUUID() };
    this.reallocs.push(r);
    return { ...r };
  }

  async deleteReallocation(userId: string, id: string) {
    const before = this.reallocs.length;
    this.reallocs = this.reallocs.filter((r) => !(r.userId === userId && r.id === id));
    return this.reallocs.length < before;
  }

  async listReallocations(userId: string, limit: number) {
    return this.reallocs
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
      .slice(0, limit);
  }

  async getDailyGoal(userId: string) {
    const g = this.goals.get(userId);
    return g ? { ...g } : null;
  }

  async setDailyGoal(userId: string, goal: DailyGoal | null) {
    if (goal) this.goals.set(userId, { ...goal });
    else this.goals.delete(userId);
  }

  async getPayday(userId: string) {
    return this.paydays.get(userId) ?? 1;
  }

  async setPayday(userId: string, payday: number) {
    if (payday === 1) this.paydays.delete(userId);
    else this.paydays.set(userId, payday);
  }

  private timelines = new Map<string, string>();
  async advanceTimeline(userId: string, through: string) {
    const prev = this.timelines.get(userId) ?? null;
    if (prev !== null && prev >= through) return { advanced: false, prev };
    this.timelines.set(userId, through);
    return { advanced: true, prev };
  }

  async listBadges(userId: string) {
    return (this.badges.get(userId) ?? []).map((b) => ({ ...b }));
  }

  async addBadge(userId: string, code: string) {
    const list = this.badges.get(userId) ?? [];
    if (list.some((b) => b.code === code)) return false;
    list.push({ code, earnedAt: new Date().toISOString() });
    this.badges.set(userId, list);
    return true;
  }

  async resetDemo(userId: string) {
    const user = this.users.get(userId);
    if (!user?.demoTemplate) throw new Error('Chỉ khôi phục được tài khoản demo');
    this.wipe(userId);
    this.loadSeed(user.demoTemplate, userId);
  }

  async cloneDemo(template: 'demo1' | 'demo2') {
    return this.loadSeed(template, `u_${template}_${randomUUID().slice(0, 8)}`);
  }

  async getChallenge(userId: string, weekStart: string) {
    const row = (this.challenges.get(userId) ?? []).find((c) => c.weekStart === weekStart);
    return row ? { ...row } : null;
  }

  async saveChallenge(row: ChallengeRow) {
    const list = (this.challenges.get(row.userId) ?? []).filter((c) => c.weekStart !== row.weekStart);
    list.push({ ...row });
    this.challenges.set(row.userId, list);
  }

  async listChallenges(userId: string) {
    return (this.challenges.get(userId) ?? []).map((c) => ({ ...c })).sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  }

  async listBankLinks(userId: string) {
    return this.bankLinks.filter((b) => b.userId === userId).map((b) => ({ ...b }));
  }

  async addBankLink(row: Omit<BankLinkRow, 'id' | 'linkedAt'>) {
    const r: BankLinkRow = { ...row, id: randomUUID(), linkedAt: new Date().toISOString() };
    this.bankLinks.push(r);
    return { ...r };
  }

  async deleteBankLink(userId: string, id: string) {
    const before = this.bankLinks.length;
    this.bankLinks = this.bankLinks.filter((b) => !(b.userId === userId && b.id === id));
    return this.bankLinks.length < before;
  }

  async createSplit(row: Omit<SplitRow, 'id' | 'createdAt'>, members: (Pick<SplitMemberRow, 'name' | 'amount' | 'items'> & { external?: boolean | null })[]) {
    const split: SplitRow = { ...row, id: randomUUID(), createdAt: new Date().toISOString() };
    this.splits.push(split);
    for (const m of members) this.splitMembers.push({ id: randomUUID(), splitId: split.id, name: m.name, amount: m.amount, items: m.items, paid: 0, paidAt: null, note: null, external: m.external ?? null });
    return { ...split };
  }

  async listSplits(userId: string) {
    return this.splits
      .filter((x) => x.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((split) => ({ split: { ...split }, members: this.splitMembers.filter((m) => m.splitId === split.id).map((m) => ({ ...m })) }));
  }

  async getSplit(userId: string, id: string) {
    const split = this.splits.find((x) => x.userId === userId && x.id === id);
    return split ? { split: { ...split }, members: this.splitMembers.filter((m) => m.splitId === id).map((m) => ({ ...m })) } : null;
  }

  async updateSplit(userId: string, id: string, patch: Partial<Pick<SplitRow, 'dueDate'>>) {
    const split = this.splits.find((x) => x.userId === userId && x.id === id);
    if (!split) return false;
    Object.assign(split, patch);
    return true;
  }

  async updateSplitMember(userId: string, splitId: string, memberId: string, patch: Partial<Pick<SplitMemberRow, 'paid' | 'paidAt' | 'note' | 'external'>>) {
    if (!this.splits.some((x) => x.userId === userId && x.id === splitId)) return false;
    const m = this.splitMembers.find((x) => x.splitId === splitId && x.id === memberId);
    if (!m) return false;
    Object.assign(m, patch);
    return true;
  }

  async deleteSplit(userId: string, id: string) {
    const before = this.splits.length;
    this.splits = this.splits.filter((x) => !(x.userId === userId && x.id === id));
    if (this.splits.length === before) return false;
    this.splitMembers = this.splitMembers.filter((m) => m.splitId !== id);
    return true;
  }

  async claimIdempotency(row: Pick<IdempotencyRow, 'userId' | 'key' | 'route' | 'requestHash'>): Promise<IdempotencyClaim> {
    const cutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
    for (const [k, v] of this.idem) if (v.createdAt < cutoff) this.idem.delete(k);
    const id = `${row.userId}|${row.key}`;
    const have = this.idem.get(id);
    if (have) return { state: 'existing', row: { ...have } };
    this.idem.set(id, { ...row, status: null, response: null, createdAt: new Date().toISOString() });
    return { state: 'claimed' };
  }

  async getIdempotency(userId: string, key: string) {
    const r = this.idem.get(`${userId}|${key}`);
    return r ? { ...r } : null;
  }

  async completeIdempotency(userId: string, key: string, status: number, response: unknown) {
    const r = this.idem.get(`${userId}|${key}`);
    if (r) this.idem.set(`${userId}|${key}`, { ...r, status, response });
  }

  async releaseIdempotency(userId: string, key: string) {
    this.idem.delete(`${userId}|${key}`);
  }

  async getChatSession(userId: string, sessionId: string) {
    const r = this.chatSessions.get(`${userId}|${sessionId}`);
    if (!r || Date.parse(r.updatedAt) <= Date.now() - CHAT_SESSION_TTL_MS) return null;
    return { ...r, history: r.history.map((m) => ({ ...m })) };
  }

  async saveChatSession(row: ChatSessionRow) {
    const cutoff = Date.now() - CHAT_SESSION_TTL_MS;
    for (const [k, v] of this.chatSessions) if (Date.parse(v.updatedAt) <= cutoff) this.chatSessions.delete(k);
    this.chatSessions.set(`${row.userId}|${row.sessionId}`, { ...row, history: row.history.map((m) => ({ ...m })) });
  }

  async listMemoryNotes(userId: string) {
    return this.notes.filter((n) => n.userId === userId).map((n) => ({ ...n }));
  }

  async addMemoryNote(userId: string, text: string) {
    if (this.notes.some((n) => n.userId === userId && n.text === text)) return null;
    const row: MemoryNoteRow = { id: randomUUID(), userId, text, createdAt: new Date().toISOString() };
    this.notes.push(row);
    return { ...row };
  }

  async deleteMemoryNote(userId: string, id: string) {
    const before = this.notes.length;
    this.notes = this.notes.filter((n) => !(n.userId === userId && n.id === id));
    return this.notes.length !== before;
  }
}
