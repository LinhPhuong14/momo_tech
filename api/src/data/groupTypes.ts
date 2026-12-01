import type { GroupDayStatus, GroupExceptionStatus, GroupReasonCode } from '@app/shared';

/** Chuỗi chung: dữ liệu nhóm, thành viên, ngày đã chốt, miễn trừ, lời nhắc, xu, đồ của thú. */

export interface GroupRow {
  id: string;
  name: string;
  dailyCap: number;
  ownerId: string;
  inviteCode: string;
  inviteExpires: string; // YYYY-MM-DD, hết hạn sau ngày này
  createdOn: string; // YYYY-MM-DD (giờ VN): ngày đầu tiên được tính
  petXp: number;
}

export interface MemberRow {
  groupId: string;
  userId: string;
  cap: number;
  shareAmounts: boolean;
  joinedOn: string;
}

export interface GroupDayRow {
  groupId: string;
  date: string;
  status: GroupDayStatus;
}

export interface ExceptionRow {
  id: string;
  groupId: string;
  userId: string;
  date: string;
  reasonCode: GroupReasonCode;
  reasonText: string | null;
  status: GroupExceptionStatus;
}

export interface VoteRow {
  exceptionId: string;
  userId: string;
  approve: boolean;
}

export interface NudgeRow {
  groupId: string;
  fromUser: string;
  toUser: string;
  date: string;
  seen: boolean;
}

export type CoinKind = 'earn' | 'gift_in' | 'gift_out' | 'spend';
export interface CoinRow {
  userId: string;
  delta: number;
  kind: CoinKind;
  /** earn: ngày được cộng; gift: id người kia; spend: mã món đồ. */
  ref: string;
  date: string;
}

export interface PetItemRow {
  groupId: string;
  itemCode: string;
  boughtBy: string;
  date: string;
}

/** Kết quả chốt một ngày: chỉ áp XP và xu khi ngày này chưa được chốt trước đó (2 thành viên cùng mở app). */
export interface CloseDay {
  day: GroupDayRow;
  xp: number;
  coins: { userId: string; amount: number }[];
}

/**
 * Nạp sẵn một nhóm có lịch sử trong một lần ghi (nhóm mẫu của tài khoản demo): nhóm, thành viên, các ngày đã chốt
 * (XP cộng thẳng vào thú), xu kiếm được, đồ đã mua (trừ xu), xin miễn, phiếu và lời nhắc. Không kiểm tra luật
 * (đủ xu, đủ chỗ): người gọi tự bảo đảm dữ liệu hợp lệ.
 */
export interface GroupSeed {
  group: GroupRow;
  members: MemberRow[];
  days: CloseDay[];
  items: { item: PetItemRow; price: number }[];
  exceptions: ExceptionRow[];
  votes: VoteRow[];
  nudges: NudgeRow[];
}

export interface GroupRepo {
  /** Ghi cả `GroupSeed` trong một giao dịch (Pg: vài câu INSERT nhiều dòng thay cho hàng chục lượt đi về). */
  seedGroup(seed: GroupSeed): Promise<void>;
  createGroup(group: GroupRow, owner: MemberRow): Promise<void>;
  getGroup(id: string): Promise<GroupRow | null>;
  getGroupByCode(code: string): Promise<GroupRow | null>;
  updateGroup(id: string, patch: Partial<Pick<GroupRow, 'name' | 'dailyCap' | 'inviteCode' | 'inviteExpires' | 'ownerId'>>): Promise<void>;
  deleteGroup(id: string): Promise<void>;

  getMembership(userId: string): Promise<MemberRow | null>;
  listMembers(groupId: string): Promise<MemberRow[]>;
  /** false nếu user đã ở một nhóm hoặc nhóm đã đủ người. */
  addMember(row: MemberRow, maxMembers: number): Promise<boolean>;
  updateMember(groupId: string, userId: string, patch: Partial<Pick<MemberRow, 'cap' | 'shareAmounts'>>): Promise<void>;
  removeMember(groupId: string, userId: string): Promise<void>;

  /** Mới nhất trước, tối đa `limit`. */
  listDays(groupId: string, limit: number): Promise<GroupDayRow[]>;
  /** Ghi ngày đã chốt + cộng XP + cộng xu trong một lần; false nếu ngày đó đã có (không cộng lại). */
  closeDay(c: CloseDay): Promise<boolean>;

  addException(row: ExceptionRow): Promise<void>;
  getException(id: string): Promise<ExceptionRow | null>;
  /** Yêu cầu có `date` ≥ from, mới nhất trước. */
  listExceptions(groupId: string, from: string): Promise<ExceptionRow[]>;
  setExceptionStatus(id: string, status: GroupExceptionStatus): Promise<void>;
  /** false nếu đã bỏ phiếu. */
  addVote(row: VoteRow): Promise<boolean>;
  listVotes(exceptionIds: string[]): Promise<VoteRow[]>;

  /** false nếu hôm nay đã nhắc người này. */
  addNudge(row: NudgeRow): Promise<boolean>;
  listNudges(groupId: string, date: string): Promise<NudgeRow[]>;
  markNudgesSeen(groupId: string, toUser: string): Promise<void>;

  coinBalance(userId: string): Promise<number>;
  /** Tổng xu `toUser` đã nhận trong ngày. */
  giftedTo(toUser: string, date: string): Promise<number>;
  /** Chuyển xu trong một giao dịch; 'insufficient' nếu không đủ. */
  transferCoins(from: string, to: string, amount: number, date: string): Promise<'ok' | 'insufficient'>;
  /** Trừ xu và thêm đồ cho thú trong một giao dịch. `unique`: phụ kiện chỉ mua một lần mỗi nhóm. */
  buyPetItem(item: PetItemRow, price: number, unique: boolean): Promise<'ok' | 'insufficient' | 'owned'>;
  listPetItems(groupId: string): Promise<PetItemRow[]>;
}
