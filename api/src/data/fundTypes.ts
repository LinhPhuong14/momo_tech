import type { CategoryKey } from '@app/shared';

/**
 * Quỹ chung nhóm (#14, Linh 02/12): nhóm góp trước vào một quỹ (chuyến đi, tiền nhà) do người dùng giữ, mỗi khoản chi
 * trừ vào quỹ. Chỉ phần người dùng tự góp tính vào ngân sách cá nhân (ghi thành một khoản chi); khoản chi từ quỹ thì không.
 * Thành viên và các lần góp/chi lưu kèm trong một dòng (vài chục người, vài trăm lần), đổi có điều kiện theo `version`.
 */
export interface FundMember {
  id: string;
  name: string;
  /** Người dùng (thủ quỹ). */
  isMe: boolean;
  /** Mức cam kết góp; 0 = không đặt. */
  pledge: number;
}
export interface FundEntry {
  id: string;
  kind: 'contribution' | 'expense';
  /** Người góp (contribution); null với khoản chi. */
  memberId: string | null;
  amount: number;
  description: string;
  date: string;
  /** Lần góp của chính người dùng: khoản chi cá nhân tương ứng. */
  txId: string | null;
  /** bank = tự khớp từ tiền về ngân hàng liên kết. */
  source: 'manual' | 'bank';
  createdAt: string;
}
export interface FundRow {
  id: string;
  userId: string;
  code: string;
  title: string;
  /** Mục chi của phần người dùng góp (đi chơi → Giải trí, tiền nhà → Hóa đơn). */
  category: CategoryKey;
  payeeBank: string | null;
  payeeAccount: string | null;
  payeeName: string | null;
  members: FundMember[];
  entries: FundEntry[];
  version: number;
  createdAt: string;
  closedAt: string | null;
}

export interface FundRepo {
  addFund(row: Omit<FundRow, 'id' | 'createdAt' | 'closedAt' | 'version' | 'entries'>): Promise<FundRow>;
  /** Mới nhất trước. */
  listFunds(userId: string): Promise<FundRow[]>;
  getFund(userId: string, id: string): Promise<FundRow | null>;
  /** Ghi khi `version` còn đúng (rồi tăng 1); null nếu request khác đã ghi trước. */
  updateFund(userId: string, id: string, version: number, patch: Partial<Pick<FundRow, 'members' | 'entries' | 'closedAt'>>): Promise<FundRow | null>;
  deleteFund(userId: string, id: string): Promise<boolean>;
}
