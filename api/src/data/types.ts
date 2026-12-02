import type { BankFeedRepo } from './bankFeedTypes';
import type { InstallmentRepo } from './installmentTypes';
import type { FundRepo } from './fundTypes';
import type { CategoryKey, ChallengeStatus, Priority } from '@app/shared';
import type { GroupRepo } from './groupTypes';

export interface UserRow {
  id: string;
  name: string;
  email: string;
  /** null với tài khoản demo (đăng nhập 1 chạm). */
  passwordHash: string | null;
  /** id tài khoản mẫu nếu là bản nhân bản demo. */
  demoTemplate: 'demo1' | 'demo2' | null;
}

/** Email đã có tài khoản thật (kể cả khi 2 request đăng ký chạy cùng lúc). */
export class EmailTakenError extends Error {
  constructor() {
    super('email_taken');
  }
}

export interface BudgetRow {
  key: CategoryKey;
  label: string;
  icon: string;
  /** null = không đặt ngân sách. */
  limit: number | null;
  priority: Priority;
}

export interface TransactionRow {
  id: string;
  userId: string;
  amount: number; // VND, > 0
  category: CategoryKey;
  merchant: string | null;
  date: string; // YYYY-MM-DD (giờ VN)
  description: string | null;
  isIncome: boolean;
  /** Lúc ghi (ISO). Dữ liệu mẫu và bản ghi cũ có thể trùng nhau; dùng để biết "khoản vừa ghi". */
  createdAt?: string;
}

export type TransactionPatch = Partial<Pick<TransactionRow, 'amount' | 'category' | 'merchant' | 'date' | 'description'>>;

export interface AlertEventRow {
  userId: string;
  month: string;
  category: CategoryKey;
  level: 'near' | 'over';
  /** limit lúc phát cảnh báo; limit đổi → cho phép cảnh báo lại. */
  limitSnapshot: number;
  status: 'open' | 'dismissed' | 'resolved';
  createdAt: string;
}

export interface DailyGoal {
  amount: number;
  /** 'YYYY-MM-DD': ngày trước đó vẫn dùng mức tự tính. */
  from: string;
}

export interface BadgeRow {
  code: string;
  earnedAt: string; // ISO
}

export interface ReallocationRow {
  id: string;
  userId: string;
  month: string;
  fromCategory: CategoryKey;
  toCategory: CategoryKey;
  amount: number;
  appliedAt: string; // ISO
}

/**
 * Lớp truy cập dữ liệu. Có 2 bản: memoryRepo (dev/test) và pgRepo (prod).
 * Service KHÔNG import thẳng DB, chỉ dùng interface này.
 */
export interface Repo {
  getUser(id: string): Promise<UserRow | null>;
  /** Tài khoản thật (không phải demo/bản sao) theo email đã chuẩn hoá chữ thường. */
  findUserByEmail(email: string): Promise<UserRow | null>;
  /** Tạo tài khoản thật; email trùng → ném EmailTakenError. */
  createUser(row: UserRow): Promise<UserRow>;
  /** Đổi tên hoặc mật khẩu (đã băm); null nếu không có user. */
  updateUser(id: string, patch: Partial<Pick<UserRow, 'name' | 'passwordHash'>>): Promise<UserRow | null>;
  /** Xoá tài khoản và mọi dữ liệu của nó (ngân sách, giao dịch, cảnh báo, tái phân bổ, mục tiêu, huy hiệu). */
  deleteUser(id: string): Promise<void>;
  listBudgets(userId: string, month: string): Promise<BudgetRow[]>;
  upsertBudgets(userId: string, month: string, items: BudgetRow[]): Promise<void>;
  /** Cộng/trừ limit của 1 danh mục (dùng cho tái phân bổ). */
  adjustLimit(userId: string, month: string, key: CategoryKey, delta: number): Promise<void>;
  listTransactions(userId: string, from: string, to: string): Promise<TransactionRow[]>;
  addTransaction(row: Omit<TransactionRow, 'id'>): Promise<TransactionRow>;
  /** Thêm nhiều giao dịch trong một lần ghi (nhập CSV): lỗi thì không dòng nào được lưu. */
  addTransactions(rows: Omit<TransactionRow, 'id'>[]): Promise<number>;
  getTransaction(userId: string, id: string): Promise<TransactionRow | null>;
  /** Sửa khoản chi của chính user; null nếu không có. */
  updateTransaction(userId: string, id: string, patch: TransactionPatch): Promise<TransactionRow | null>;
  /** true nếu đã xoá; false nếu không có (hoặc của user khác). */
  deleteTransaction(userId: string, id: string): Promise<boolean>;
  listAlerts(userId: string, month: string): Promise<AlertEventRow[]>;
  addAlert(row: AlertEventRow): Promise<void>;
  setAlertStatus(userId: string, month: string, category: CategoryKey, status: AlertEventRow['status']): Promise<void>;
  addReallocation(row: Omit<ReallocationRow, 'id'>): Promise<ReallocationRow>;
  listReallocations(userId: string, limit: number): Promise<ReallocationRow[]>;
  /** Xoá một bản ghi chuyển hạn mức (hoàn tác); false nếu không còn (đã hoàn tác ở tab khác). */
  deleteReallocation(userId: string, id: string): Promise<boolean>;
  /** Xóa dữ liệu của user và nạp lại seed theo tài khoản mẫu. */
  /** Mục tiêu ngày người dùng tự đặt, áp dụng từ ngày `from` (US-05 rule 1: có thể override). */
  getDailyGoal(userId: string): Promise<DailyGoal | null>;
  setDailyGoal(userId: string, goal: DailyGoal | null): Promise<void>;
  /** Ngày lương 1..28: kỳ ngân sách bắt đầu từ ngày này (1 = tháng dương lịch). */
  getPayday(userId: string): Promise<number>;
  setPayday(userId: string, payday: number): Promise<void>;
  /**
   * Dời mốc "đã tự sinh dữ liệu tới ngày" lên `through` một cách nguyên tử. advanced = false khi mốc đã ≥ through
   * (request khác vừa làm), để không sinh trùng. prev là mốc cũ (null nếu chưa từng sinh).
   */
  advanceTimeline(userId: string, through: string): Promise<{ advanced: boolean; prev: string | null }>;
  /** Huy hiệu streak đã đạt (lưu vĩnh viễn, US-05). */
  listBadges(userId: string): Promise<BadgeRow[]>;
  /** true nếu vừa thêm; false nếu đã có. */
  addBadge(userId: string, code: string): Promise<boolean>;
  resetDemo(userId: string): Promise<void>;
  /** Tạo user mới mang dữ liệu seed của mẫu, trả id. */
  cloneDemo(template: 'demo1' | 'demo2'): Promise<UserRow>;
}

/** Thử thách tuần: một dòng mỗi user mỗi tuần (Thứ Hai). */
export interface ChallengeRow {
  userId: string;
  weekStart: string;
  category: CategoryKey;
  target: number;
  status: ChallengeStatus;
  swapped: boolean;
}

/** Lưu thử thách tuần (tách khỏi Repo chính để dễ cài song song). */
export interface ChallengeRepo {
  getChallenge(userId: string, weekStart: string): Promise<ChallengeRow | null>;
  /** Tạo hoặc ghi đè theo (userId, weekStart). */
  saveChallenge(row: ChallengeRow): Promise<void>;
  /** Mới nhất trước. */
  listChallenges(userId: string): Promise<ChallengeRow[]>;
}
export interface Repo extends ChallengeRepo {}
export interface Repo {
  /** Chuỗi chung nhóm/cặp, thú nuôi, xu (xem groupTypes.ts). */
  readonly groups: GroupRepo;
  /** Khoản từ ngân hàng liên kết chưa phân loại (xem bankFeedTypes.ts). */
  readonly bankFeed: BankFeedRepo;
  /** Trả góp mô phỏng (xem installmentTypes.ts). */
  readonly installments: InstallmentRepo;
  /** Quỹ chung nhóm (xem fundTypes.ts). */
  readonly funds: FundRepo;
}

/** Liên kết ngân hàng mô phỏng: chỉ lưu 4 số cuối tài khoản, không lưu số đầy đủ hay tên chủ tài khoản. */
export interface BankLinkRow {
  id: string;
  userId: string;
  bankCode: string;
  last4: string;
  linkedAt: string; // ISO
}
export interface BankLinkRepo {
  /** Cũ nhất trước. */
  listBankLinks(userId: string): Promise<BankLinkRow[]>;
  addBankLink(row: Omit<BankLinkRow, 'id' | 'linkedAt'>): Promise<BankLinkRow>;
  deleteBankLink(userId: string, id: string): Promise<boolean>;
}
export interface Repo extends BankLinkRepo {}

/** Chia tiền nhóm: một khoản bạn trả cho cả nhóm và phần từng người nợ lại. */
export interface SplitRow {
  id: string;
  userId: string;
  code: string;
  title: string;
  total: number;
  payeeBank: string;
  payeeAccount: string;
  payeeName: string;
  transactionId: string | null;
  /** Hạn trả (YYYY-MM-DD); null = không đặt (nhắc sau 1 ngày như trước). */
  dueDate: string | null;
  createdAt: string; // ISO
}
export interface SplitMemberRow {
  id: string;
  splitId: string;
  name: string;
  amount: number;
  items: string | null;
  paid: number;
  paidAt: string | null;
  note: string | null;
  /** Không dùng MoMo (chỉ chuyển khoản ngân hàng): hiện nhãn "(ngoài MoMo)". null = chưa đặt. */
  external: boolean | null;
}
export interface SplitRepo {
  createSplit(row: Omit<SplitRow, 'id' | 'createdAt'>, members: (Pick<SplitMemberRow, 'name' | 'amount' | 'items'> & { external?: boolean | null })[]): Promise<SplitRow>;
  updateSplit(userId: string, id: string, patch: Partial<Pick<SplitRow, 'dueDate'>>): Promise<boolean>;
  /** Mới nhất trước. */
  listSplits(userId: string): Promise<{ split: SplitRow; members: SplitMemberRow[] }[]>;
  getSplit(userId: string, id: string): Promise<{ split: SplitRow; members: SplitMemberRow[] } | null>;
  updateSplitMember(userId: string, splitId: string, memberId: string, patch: Partial<Pick<SplitMemberRow, 'paid' | 'paidAt' | 'note' | 'external'>>): Promise<boolean>;
  deleteSplit(userId: string, id: string): Promise<boolean>;
}
export interface Repo extends SplitRepo {}

/**
 * Khoá chống ghi trùng (header `Idempotency-Key`) cho các API ghi tiền: lưu theo (userId, key) 24 giờ.
 * `claim` chiếm khoá nguyên tử: lần đầu được 'claimed'; lần sau nhận bản ghi đang có (đã xong thì kèm status + body).
 */
export interface IdempotencyRow {
  userId: string;
  key: string;
  route: string;
  requestHash: string;
  /** null khi lần đầu còn đang chạy. */
  status: number | null;
  response: unknown;
  createdAt: string; // ISO
}
export type IdempotencyClaim = { state: 'claimed' } | { state: 'existing'; row: IdempotencyRow };
export interface IdempotencyRepo {
  claimIdempotency(row: Pick<IdempotencyRow, 'userId' | 'key' | 'route' | 'requestHash'>): Promise<IdempotencyClaim>;
  getIdempotency(userId: string, key: string): Promise<IdempotencyRow | null>;
  completeIdempotency(userId: string, key: string, status: number, response: unknown): Promise<void>;
  /** Lần đầu lỗi máy chủ: nhả khoá để thử lại được. */
  releaseIdempotency(userId: string, key: string): Promise<void>;
}
export interface Repo extends IdempotencyRepo {}

/**
 * Phiên chat (lịch sử ngắn + số lượt) lưu theo (userId, sessionId). Trên serverless mỗi tin có thể rơi vào một instance
 * khác, nên phiên không được chỉ nằm trong RAM: lượt nối tiếp ("tại sao?", "còn giải trí thì sao?") cần lịch sử trước.
 * Phiên quá CHAT_SESSION_TTL_MS kể từ lần cuối coi như hết (đọc ra null) và được dọn dần khi ghi.
 */
export interface ChatSessionRow {
  userId: string;
  sessionId: string;
  turns: number;
  /** Tối đa vài lượt gần nhất, chỉ vai user / assistant. */
  history: { role: 'user' | 'assistant'; content: string }[];
  updatedAt: string; // ISO
}
export const CHAT_SESSION_TTL_MS = 6 * 60 * 60 * 1000;
export interface ChatSessionRepo {
  /** null nếu chưa có hoặc đã quá hạn. */
  getChatSession(userId: string, sessionId: string): Promise<ChatSessionRow | null>;
  /** Tạo hoặc ghi đè theo (userId, sessionId). */
  saveChatSession(row: ChatSessionRow): Promise<void>;
}
export interface Repo extends ChatSessionRepo {}

/**
 * Điều người dùng nhờ trợ lý nhớ qua các phiên chat ("mình đang để dành cho Tết", "mình ăn chay"). Chỉ thêm khi người
 * dùng bấm Lưu trên thẻ xem trước; xem và xoá ở Cài đặt. Trùng nội dung với một ghi nhớ đang có thì không thêm.
 */
export interface MemoryNoteRow {
  id: string;
  userId: string;
  text: string;
  createdAt: string; // ISO
}
export interface MemoryNoteRepo {
  /** Cũ nhất trước. */
  listMemoryNotes(userId: string): Promise<MemoryNoteRow[]>;
  /** null nếu đã có ghi nhớ cùng nội dung (bấm Lưu hai lần, hai tab). */
  addMemoryNote(userId: string, text: string): Promise<MemoryNoteRow | null>;
  /** true nếu đã xoá; false nếu không có (hoặc của user khác). */
  deleteMemoryNote(userId: string, id: string): Promise<boolean>;
}
export interface Repo extends MemoryNoteRepo {}
