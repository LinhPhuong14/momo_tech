import { randomUUID } from 'node:crypto';
import type { BankEventRow, BankEventStatus, BankFeedRepo } from './bankFeedTypes';

/** Bản trong RAM (dev, test). */
export class MemoryBankFeedRepo implements BankFeedRepo {
  private rows: BankEventRow[] = [];

  wipeUser(userId: string): void {
    this.rows = this.rows.filter((r) => r.userId !== userId);
  }

  async addBankEvents(rows: Parameters<BankFeedRepo['addBankEvents']>[0]) {
    const now = new Date().toISOString();
    const out = rows.map((r): BankEventRow => ({ ...r, id: randomUUID(), status: 'pending', txIds: [], createdAt: now, resolvedAt: null }));
    this.rows.push(...out);
    return out.map((r) => ({ ...r, txIds: [...r.txIds] }));
  }

  async listBankEvents(userId: string, status?: BankEventStatus) {
    return this.rows
      .filter((r) => r.userId === userId && (!status || r.status === status))
      .sort((a, b) => (a.windowTo < b.windowTo ? 1 : a.windowTo > b.windowTo ? -1 : 0))
      .map((r) => ({ ...r, txIds: [...r.txIds] }));
  }

  async getBankEvent(userId: string, id: string) {
    const r = this.rows.find((x) => x.userId === userId && x.id === id);
    return r ? { ...r, txIds: [...r.txIds] } : null;
  }

  async resolveBankEvent(userId: string, id: string, status: Exclude<BankEventStatus, 'pending'>, txIds: string[]) {
    const r = this.rows.find((x) => x.userId === userId && x.id === id && x.status === 'pending');
    if (!r) return null;
    r.status = status;
    r.txIds = [...txIds];
    r.resolvedAt = new Date().toISOString();
    return { ...r, txIds: [...r.txIds] };
  }

  async lastBankSync(userId: string, bankLinkId: string) {
    return this.rows.filter((r) => r.userId === userId && r.bankLinkId === bankLinkId).reduce<string | null>((m, r) => (m === null || r.windowTo > m ? r.windowTo : m), null);
  }
}
