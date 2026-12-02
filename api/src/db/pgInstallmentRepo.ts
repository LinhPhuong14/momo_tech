import { and, desc, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { CategoryKey } from '@app/shared';
import type { InstallmentRepo, InstallmentRow } from '../data/installmentTypes';
import * as s from './schema';

type Db = NodePgDatabase<typeof s>;
const iso = (v: string | null) => (v === null ? null : new Date(v).toISOString());

function view(r: typeof s.installments.$inferSelect): InstallmentRow {
  return {
    id: r.id,
    userId: r.userId,
    title: r.title,
    total: r.total,
    months: r.months,
    category: r.category as CategoryKey,
    purchaseDate: r.purchaseDate,
    merchant: r.merchant,
    fromTransaction: r.fromTransaction,
    paidCount: r.paidCount,
    paymentTxIds: Array.isArray(r.paymentTxIds) ? (r.paymentTxIds as string[]) : [],
    budgetMoves: r.budgetMoves && typeof r.budgetMoves === 'object' ? (r.budgetMoves as InstallmentRow['budgetMoves']) : {},
    createdAt: iso(r.createdAt)!,
    canceledAt: iso(r.canceledAt),
  };
}

export class PgInstallmentRepo implements InstallmentRepo {
  constructor(private db: Db) {}

  async addInstallment(row: Parameters<InstallmentRepo['addInstallment']>[0]) {
    const [r] = await this.db.insert(s.installments).values(row).returning();
    return view(r!);
  }

  async listInstallments(userId: string) {
    return (await this.db.select().from(s.installments).where(eq(s.installments.userId, userId)).orderBy(desc(s.installments.createdAt)).limit(100)).map(view);
  }

  async getInstallment(userId: string, id: string) {
    const [r] = await this.db.select().from(s.installments).where(and(eq(s.installments.userId, userId), eq(s.installments.id, id)));
    return r ? view(r) : null;
  }

  async claimInstallmentPayments(userId: string, id: string, from: number, to: number) {
    const out = await this.db
      .update(s.installments)
      .set({ paidCount: to })
      .where(and(eq(s.installments.userId, userId), eq(s.installments.id, id), eq(s.installments.paidCount, from), isNull(s.installments.canceledAt)))
      .returning({ id: s.installments.id });
    return out.length > 0;
  }

  async setInstallmentPaymentTxIds(userId: string, id: string, txIds: string[]) {
    await this.db.update(s.installments).set({ paymentTxIds: txIds }).where(and(eq(s.installments.userId, userId), eq(s.installments.id, id)));
  }

  async setInstallmentBudgetMoves(userId: string, id: string, moves: InstallmentRow['budgetMoves']) {
    await this.db.update(s.installments).set({ budgetMoves: moves }).where(and(eq(s.installments.userId, userId), eq(s.installments.id, id)));
  }

  async cancelInstallment(userId: string, id: string) {
    const [r] = await this.db
      .update(s.installments)
      .set({ canceledAt: new Date().toISOString() })
      .where(and(eq(s.installments.userId, userId), eq(s.installments.id, id), isNull(s.installments.canceledAt)))
      .returning();
    return r ? view(r) : null;
  }
}
