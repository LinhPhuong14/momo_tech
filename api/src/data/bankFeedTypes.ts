/**
 * Khoản từ ngân hàng liên kết chưa phân loại (Linh 02/12, biên bản 29/11 mục 5). Ngân hàng liên kết không báo từng giao
 * dịch tức thì: Ví chỉ thấy số dư đổi sau mỗi lần đồng bộ. Mỗi lần chênh số dư thành một dòng; một lần giảm có thể gồm
 * nhiều khoản chi, nên người dùng phân loại (có thể tách thành nhiều khoản) hoặc bỏ qua (chuyển khoản giữa tài khoản mình).
 */
export type BankEventDirection = 'out' | 'in';
export type BankEventStatus = 'pending' | 'classified' | 'skipped' | 'matched';

export interface BankEventRow {
  id: string;
  userId: string;
  bankLinkId: string;
  bankCode: string;
  last4: string;
  /** Số tiền chênh (luôn dương); `direction` cho biết số dư giảm hay tăng. */
  amount: number;
  direction: BankEventDirection;
  /** Khoảng thời gian giữa hai lần đồng bộ mà số dư đổi (ISO). Không biết giờ chính xác của từng khoản. */
  windowFrom: string;
  windowTo: string;
  /** Ngày ghi sổ (YYYY-MM-DD, giờ VN) = ngày của windowTo. */
  date: string;
  /** Tiền vào: tên người chuyển và nội dung như sao kê (dùng để đối chiếu chia tiền). */
  senderName: string | null;
  memo: string | null;
  status: BankEventStatus;
  /** Các khoản chi đã ghi khi phân loại, hoặc khoản thu khi khớp chia tiền. */
  txIds: string[];
  createdAt: string;
  resolvedAt: string | null;
}

export interface BankFeedRepo {
  addBankEvents(rows: Omit<BankEventRow, 'id' | 'createdAt' | 'resolvedAt' | 'status' | 'txIds'>[]): Promise<BankEventRow[]>;
  /** Mới nhất trước. */
  listBankEvents(userId: string, status?: BankEventStatus): Promise<BankEventRow[]>;
  getBankEvent(userId: string, id: string): Promise<BankEventRow | null>;
  /** Chỉ đổi khi dòng còn `pending`; trả null nếu không còn chờ (đã có người xử lý trước). */
  resolveBankEvent(userId: string, id: string, status: Exclude<BankEventStatus, 'pending'>, txIds: string[]): Promise<BankEventRow | null>;
  /** Lần đồng bộ gần nhất của một liên kết (windowTo lớn nhất), null nếu chưa đồng bộ lần nào. */
  lastBankSync(userId: string, bankLinkId: string): Promise<string | null>;
}
