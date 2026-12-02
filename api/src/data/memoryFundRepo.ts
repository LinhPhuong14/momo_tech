import { randomUUID } from 'node:crypto';
import type { FundRepo, FundRow } from './fundTypes';

const copy = (r: FundRow): FundRow => ({ ...r, members: r.members.map((m) => ({ ...m })), entries: r.entries.map((e) => ({ ...e })) });

/** Bản trong RAM (dev, test). */
export class MemoryFundRepo implements FundRepo {
  private rows: FundRow[] = [];

  wipeUser(userId: string): void {
    this.rows = this.rows.filter((r) => r.userId !== userId);
  }

  async addFund(row: Parameters<FundRepo['addFund']>[0]) {
    const r: FundRow = { ...row, id: randomUUID(), entries: [], version: 0, createdAt: new Date().toISOString(), closedAt: null };
    this.rows.push(copy(r));
    return copy(r);
  }

  async listFunds(userId: string) {
    return this.rows
      .filter((r) => r.userId === userId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .map(copy);
  }

  async getFund(userId: string, id: string) {
    const r = this.rows.find((x) => x.userId === userId && x.id === id);
    return r ? copy(r) : null;
  }

  async updateFund(userId: string, id: string, version: number, patch: Parameters<FundRepo['updateFund']>[3]) {
    const i = this.rows.findIndex((x) => x.userId === userId && x.id === id);
    if (i < 0 || this.rows[i]!.version !== version) return null;
    this.rows[i] = copy({ ...this.rows[i]!, ...patch, version: version + 1 });
    return copy(this.rows[i]!);
  }

  async deleteFund(userId: string, id: string) {
    const n = this.rows.length;
    this.rows = this.rows.filter((x) => !(x.userId === userId && x.id === id));
    return this.rows.length < n;
  }
}
