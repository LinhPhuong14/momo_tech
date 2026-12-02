import { randomUUID } from 'node:crypto';
import type { InstallmentRepo, InstallmentRow } from './installmentTypes';

const copy = (r: InstallmentRow): InstallmentRow => ({ ...r, paymentTxIds: [...r.paymentTxIds], budgetMoves: structuredClone(r.budgetMoves) });

/** Bản trong RAM (dev, test). */
export class MemoryInstallmentRepo implements InstallmentRepo {
  private rows: InstallmentRow[] = [];

  wipeUser(userId: string): void {
    this.rows = this.rows.filter((r) => r.userId !== userId);
  }

  async addInstallment(row: Parameters<InstallmentRepo['addInstallment']>[0]) {
    const r: InstallmentRow = { ...row, id: randomUUID(), createdAt: new Date().toISOString(), canceledAt: null, paidCount: 0, paymentTxIds: [], budgetMoves: {} };
    this.rows.push(r);
    return copy(r);
  }

  async listInstallments(userId: string) {
    return this.rows
      .filter((r) => r.userId === userId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .map(copy);
  }

  async getInstallment(userId: string, id: string) {
    const r = this.rows.find((x) => x.userId === userId && x.id === id);
    return r ? copy(r) : null;
  }

  async claimInstallmentPayments(userId: string, id: string, from: number, to: number) {
    const r = this.rows.find((x) => x.userId === userId && x.id === id);
    if (!r || r.canceledAt || r.paidCount !== from) return false;
    r.paidCount = to;
    return true;
  }

  async setInstallmentPaymentTxIds(userId: string, id: string, txIds: string[]) {
    const r = this.rows.find((x) => x.userId === userId && x.id === id);
    if (r) r.paymentTxIds = [...txIds];
  }

  async setInstallmentBudgetMoves(userId: string, id: string, moves: InstallmentRow['budgetMoves']) {
    const r = this.rows.find((x) => x.userId === userId && x.id === id);
    if (r) r.budgetMoves = structuredClone(moves);
  }

  async cancelInstallment(userId: string, id: string) {
    const r = this.rows.find((x) => x.userId === userId && x.id === id);
    if (!r || r.canceledAt) return null;
    r.canceledAt = new Date().toISOString();
    return copy(r);
  }
}
