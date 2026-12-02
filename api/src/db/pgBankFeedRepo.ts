import { and, desc, eq, max } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { BankEventRow, BankEventStatus, BankFeedRepo } from '../data/bankFeedTypes';
import * as s from './schema';

type Db = NodePgDatabase<typeof s>;
const iso = (v: string | null) => (v === null ? null : new Date(v).toISOString());

function view(r: typeof s.bankEvents.$inferSelect): BankEventRow {
  return {
    id: r.id,
    userId: r.userId,
    bankLinkId: r.bankLinkId,
    bankCode: r.bankCode,
    last4: r.last4,
    amount: r.amount,
    direction: r.direction as BankEventRow['direction'],
    windowFrom: iso(r.windowFrom)!,
    windowTo: iso(r.windowTo)!,
    date: r.date,
    senderName: r.senderName,
    memo: r.memo,
    status: r.status as BankEventStatus,
    txIds: Array.isArray(r.txIds) ? (r.txIds as string[]) : [],
    createdAt: iso(r.createdAt)!,
    resolvedAt: iso(r.resolvedAt),
  };
}

export class PgBankFeedRepo implements BankFeedRepo {
  constructor(private db: Db) {}

  async addBankEvents(rows: Parameters<BankFeedRepo['addBankEvents']>[0]) {
    if (rows.length === 0) return [];
    const out = await this.db.insert(s.bankEvents).values(rows).returning();
    return out.map(view);
  }

  async listBankEvents(userId: string, status?: BankEventStatus) {
    const where = status ? and(eq(s.bankEvents.userId, userId), eq(s.bankEvents.status, status)) : eq(s.bankEvents.userId, userId);
    return (await this.db.select().from(s.bankEvents).where(where).orderBy(desc(s.bankEvents.windowTo)).limit(200)).map(view);
  }

  async getBankEvent(userId: string, id: string) {
    const [r] = await this.db.select().from(s.bankEvents).where(and(eq(s.bankEvents.userId, userId), eq(s.bankEvents.id, id)));
    return r ? view(r) : null;
  }

  async resolveBankEvent(userId: string, id: string, status: Exclude<BankEventStatus, 'pending'>, txIds: string[]) {
    const [r] = await this.db
      .update(s.bankEvents)
      .set({ status, txIds, resolvedAt: new Date().toISOString() })
      .where(and(eq(s.bankEvents.userId, userId), eq(s.bankEvents.id, id), eq(s.bankEvents.status, 'pending')))
      .returning();
    return r ? view(r) : null;
  }

  async lastBankSync(userId: string, bankLinkId: string) {
    const [r] = await this.db
      .select({ last: max(s.bankEvents.windowTo) })
      .from(s.bankEvents)
      .where(and(eq(s.bankEvents.userId, userId), eq(s.bankEvents.bankLinkId, bankLinkId)));
    return r?.last ? new Date(r.last).toISOString() : null;
  }
}
