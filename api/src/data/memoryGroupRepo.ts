import type { GroupExceptionStatus } from '@app/shared';
import type { CloseDay, CoinRow, ExceptionRow, GroupDayRow, GroupRepo, GroupRow, GroupSeed, MemberRow, NudgeRow, PetItemRow, VoteRow } from './groupTypes';

/** Bản trong RAM của GroupRepo (dev, test). Mỗi hàm chạy trọn trong một tick nên tự có tính nguyên tử. */
export class MemoryGroupRepo implements GroupRepo {
  async seedGroup(seed: GroupSeed) {
    const xp = seed.days.reduce((s, d) => s + d.xp, 0);
    this.groups.set(seed.group.id, { ...seed.group, petXp: seed.group.petXp + xp });
    for (const m of seed.members) this.members.push({ ...m });
    for (const d of seed.days) {
      this.days.push({ ...d.day });
      for (const c of d.coins) if (c.amount > 0) this.coins.push({ userId: c.userId, delta: c.amount, kind: 'earn', ref: d.day.date, date: d.day.date });
    }
    for (const { item, price } of seed.items) {
      this.coins.push({ userId: item.boughtBy, delta: -price, kind: 'spend', ref: item.itemCode, date: item.date });
      this.items.push({ ...item });
    }
    for (const e of seed.exceptions) this.exceptions.push({ ...e });
    for (const v of seed.votes) this.votes.push({ ...v });
    for (const n of seed.nudges) this.nudges.push({ ...n });
  }

  private groups = new Map<string, GroupRow>();
  private members: MemberRow[] = [];
  private days: GroupDayRow[] = [];
  private exceptions: ExceptionRow[] = [];
  private votes: VoteRow[] = [];
  private nudges: NudgeRow[] = [];
  private coins: CoinRow[] = [];
  private items: PetItemRow[] = [];

  /** Xoá tài khoản: rời nhóm, mất xu; nhóm không còn ai thì xoá luôn. */
  wipeUser(userId: string): void {
    const m = this.members.find((x) => x.userId === userId);
    this.members = this.members.filter((x) => x.userId !== userId);
    this.coins = this.coins.filter((c) => c.userId !== userId);
    this.votes = this.votes.filter((v) => v.userId !== userId);
    this.exceptions = this.exceptions.filter((e) => e.userId !== userId);
    this.nudges = this.nudges.filter((n) => n.fromUser !== userId && n.toUser !== userId);
    if (m && !this.members.some((x) => x.groupId === m.groupId)) void this.deleteGroup(m.groupId);
  }

  async createGroup(group: GroupRow, owner: MemberRow) {
    this.groups.set(group.id, { ...group });
    this.members.push({ ...owner });
  }
  async getGroup(id: string) {
    const g = this.groups.get(id);
    return g ? { ...g } : null;
  }
  async getGroupByCode(code: string) {
    for (const g of this.groups.values()) if (g.inviteCode === code) return { ...g };
    return null;
  }
  async updateGroup(id: string, patch: Partial<GroupRow>) {
    const g = this.groups.get(id);
    if (g) Object.assign(g, patch);
  }
  async deleteGroup(id: string) {
    this.groups.delete(id);
    const ex = new Set(this.exceptions.filter((e) => e.groupId === id).map((e) => e.id));
    this.members = this.members.filter((m) => m.groupId !== id);
    this.days = this.days.filter((d) => d.groupId !== id);
    this.exceptions = this.exceptions.filter((e) => e.groupId !== id);
    this.votes = this.votes.filter((v) => !ex.has(v.exceptionId));
    this.nudges = this.nudges.filter((n) => n.groupId !== id);
    this.items = this.items.filter((i) => i.groupId !== id);
  }

  async getMembership(userId: string) {
    const m = this.members.find((x) => x.userId === userId);
    return m ? { ...m } : null;
  }
  async listMembers(groupId: string) {
    return this.members.filter((m) => m.groupId === groupId).map((m) => ({ ...m }));
  }
  async addMember(row: MemberRow, maxMembers: number) {
    if (this.members.some((m) => m.userId === row.userId)) return false;
    if (this.members.filter((m) => m.groupId === row.groupId).length >= maxMembers) return false;
    this.members.push({ ...row });
    return true;
  }
  async updateMember(groupId: string, userId: string, patch: Partial<MemberRow>) {
    const m = this.members.find((x) => x.groupId === groupId && x.userId === userId);
    if (m) Object.assign(m, patch);
  }
  async removeMember(groupId: string, userId: string) {
    this.members = this.members.filter((m) => !(m.groupId === groupId && m.userId === userId));
  }

  async listDays(groupId: string, limit: number) {
    return this.days
      .filter((d) => d.groupId === groupId)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, limit)
      .map((d) => ({ ...d }));
  }
  async closeDay(c: CloseDay) {
    if (this.days.some((d) => d.groupId === c.day.groupId && d.date === c.day.date)) return false;
    this.days.push({ ...c.day });
    const g = this.groups.get(c.day.groupId);
    if (g) g.petXp += c.xp;
    for (const x of c.coins) {
      if (x.amount > 0 && !this.coins.some((r) => r.userId === x.userId && r.kind === 'earn' && r.ref === c.day.date)) {
        this.coins.push({ userId: x.userId, delta: x.amount, kind: 'earn', ref: c.day.date, date: c.day.date });
      }
    }
    return true;
  }

  async addException(row: ExceptionRow) {
    this.exceptions.push({ ...row });
  }
  async getException(id: string) {
    const e = this.exceptions.find((x) => x.id === id);
    return e ? { ...e } : null;
  }
  async listExceptions(groupId: string, from: string) {
    return this.exceptions
      .filter((e) => e.groupId === groupId && e.date >= from)
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((e) => ({ ...e }));
  }
  async setExceptionStatus(id: string, status: GroupExceptionStatus) {
    const e = this.exceptions.find((x) => x.id === id);
    if (e) e.status = status;
  }
  async addVote(row: VoteRow) {
    if (this.votes.some((v) => v.exceptionId === row.exceptionId && v.userId === row.userId)) return false;
    this.votes.push({ ...row });
    return true;
  }
  async listVotes(ids: string[]) {
    return this.votes.filter((v) => ids.includes(v.exceptionId)).map((v) => ({ ...v }));
  }

  async addNudge(row: NudgeRow) {
    if (this.nudges.some((n) => n.fromUser === row.fromUser && n.toUser === row.toUser && n.date === row.date)) return false;
    this.nudges.push({ ...row });
    return true;
  }
  async listNudges(groupId: string, date: string) {
    return this.nudges.filter((n) => n.groupId === groupId && n.date === date).map((n) => ({ ...n }));
  }
  async markNudgesSeen(groupId: string, toUser: string) {
    for (const n of this.nudges) if (n.groupId === groupId && n.toUser === toUser) n.seen = true;
  }

  async coinBalance(userId: string) {
    return this.coins.filter((c) => c.userId === userId).reduce((s, c) => s + c.delta, 0);
  }
  async giftedTo(toUser: string, date: string) {
    return this.coins.filter((c) => c.userId === toUser && c.kind === 'gift_in' && c.date === date).reduce((s, c) => s + c.delta, 0);
  }
  async transferCoins(from: string, to: string, amount: number, date: string) {
    if ((await this.coinBalance(from)) < amount) return 'insufficient' as const;
    this.coins.push({ userId: from, delta: -amount, kind: 'gift_out', ref: to, date }, { userId: to, delta: amount, kind: 'gift_in', ref: from, date });
    return 'ok' as const;
  }
  async buyPetItem(item: PetItemRow, price: number, unique: boolean) {
    if (unique && this.items.some((i) => i.groupId === item.groupId && i.itemCode === item.itemCode)) return 'owned' as const;
    if ((await this.coinBalance(item.boughtBy)) < price) return 'insufficient' as const;
    this.coins.push({ userId: item.boughtBy, delta: -price, kind: 'spend', ref: item.itemCode, date: item.date });
    this.items.push({ ...item });
    return 'ok' as const;
  }
  async listPetItems(groupId: string) {
    return this.items.filter((i) => i.groupId === groupId).map((i) => ({ ...i }));
  }
}
