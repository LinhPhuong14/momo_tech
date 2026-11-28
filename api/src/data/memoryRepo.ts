import { randomUUID } from 'node:crypto';
import type { CategoryKey } from '@app/shared';
import { todayVN } from '../lib/time';
import { buildSeed } from './seed';
import { EmailTakenError, type AlertEventRow, type BudgetRow, type ReallocationRow, type Repo, type TransactionRow, type UserRow } from './types';

/** Repo trong RAM: dev, test, và fallback khi chưa có Postgres. Mất dữ liệu khi restart. */
export class MemoryRepo implements Repo {
  private users = new Map<string, UserRow>();
  private budgets = new Map<string, BudgetRow[]>(); // `${userId}|${month}`
  private txns: TransactionRow[] = [];
  private alerts: AlertEventRow[] = [];
  private reallocs: ReallocationRow[] = [];

  constructor(seedDemo = true) {
    if (seedDemo) {
      this.loadSeed('demo1', 'u_demo1');
      this.loadSeed('demo2', 'u_demo2');
    }
  }

  private loadSeed(template: 'demo1' | 'demo2', userId: string): UserRow {
    const seed = buildSeed(template, userId, todayVN());
    this.users.set(userId, seed.user);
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
    const t = { ...row, id: randomUUID() };
    this.txns.push(t);
    return { ...t };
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

  async listReallocations(userId: string, limit: number) {
    return this.reallocs
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
      .slice(0, limit);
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
}
