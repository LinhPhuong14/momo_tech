import { and, desc, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { CategoryKey } from '@app/shared';
import type { FundEntry, FundMember, FundRepo, FundRow } from '../data/fundTypes';
import * as s from './schema';

type Db = NodePgDatabase<typeof s>;
const iso = (v: string | null) => (v === null ? null : new Date(v).toISOString());

function view(r: typeof s.funds.$inferSelect): FundRow {
  return {
    id: r.id,
    userId: r.userId,
    code: r.code,
    title: r.title,
    category: r.category as CategoryKey,
    payeeBank: r.payeeBank,
    payeeAccount: r.payeeAccount,
    payeeName: r.payeeName,
    members: Array.isArray(r.members) ? (r.members as FundMember[]) : [],
    entries: Array.isArray(r.entries) ? (r.entries as FundEntry[]) : [],
    version: r.version,
    createdAt: iso(r.createdAt)!,
    closedAt: iso(r.closedAt),
  };
}

export class PgFundRepo implements FundRepo {
  constructor(private db: Db) {}

  async addFund(row: Parameters<FundRepo['addFund']>[0]) {
    const [r] = await this.db.insert(s.funds).values(row).returning();
    return view(r!);
  }

  async listFunds(userId: string) {
    return (await this.db.select().from(s.funds).where(eq(s.funds.userId, userId)).orderBy(desc(s.funds.createdAt)).limit(50)).map(view);
  }

  async getFund(userId: string, id: string) {
    const [r] = await this.db.select().from(s.funds).where(and(eq(s.funds.userId, userId), eq(s.funds.id, id)));
    return r ? view(r) : null;
  }

  async updateFund(userId: string, id: string, version: number, patch: Parameters<FundRepo['updateFund']>[3]) {
    const [r] = await this.db
      .update(s.funds)
      .set({ ...patch, version: version + 1 })
      .where(and(eq(s.funds.userId, userId), eq(s.funds.id, id), eq(s.funds.version, version)))
      .returning();
    return r ? view(r) : null;
  }

  async deleteFund(userId: string, id: string) {
    const out = await this.db.delete(s.funds).where(and(eq(s.funds.userId, userId), eq(s.funds.id, id))).returning({ id: s.funds.id });
    return out.length > 0;
  }
}
