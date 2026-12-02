import type { CategoryKey } from '@app/shared';

/**
 * Trả góp / mua trước trả sau, mô phỏng (#14 mục 3, Linh 02/12). Một dòng là một lần mua trả góp; lịch trả tính từ
 * `installmentSchedule` (không lưu từng kỳ). Kỳ đến hạn được ghi thành khoản Hóa đơn ở lần đọc đầu tiên trong kỳ đó
 * (không cron); `paidCount` là số kỳ đã ghi, đổi có điều kiện để hai request cùng lúc không ghi trùng.
 */
export interface InstallmentRow {
  id: string;
  userId: string;
  title: string;
  total: number;
  months: number;
  /** Mục của món hàng (mua sắm, điện tử…); các kỳ trả luôn ghi vào Hóa đơn. */
  category: CategoryKey;
  /** Ngày mua (YYYY-MM-DD, giờ VN): kỳ đầu là đầu kỳ ngân sách kế tiếp. */
  purchaseDate: string;
  merchant: string | null;
  /** Chuyển từ một khoản chi đã ghi: khoản đó bị gỡ khỏi tháng mua; huỷ khi chưa trả kỳ nào thì ghi lại. */
  fromTransaction: boolean;
  paidCount: number;
  /** Các khoản Hóa đơn đã ghi cho từng kỳ, theo thứ tự kỳ. */
  paymentTxIds: string[];
  /**
   * Phần đã chuyển thật sang Hóa đơn ở từng tháng đã lưu ngân sách: { "2026-12": { food: 1_200_000, … } }. Lúc chuyển có thể
   * ít hơn kỳ trả (mục không xuống dưới mức sàn), nên huỷ chỉ trả lại đúng phần này (QC 02/12 vòng 6 A5).
   */
  budgetMoves: Record<string, Record<string, number>>;
  createdAt: string;
  canceledAt: string | null;
}

export interface InstallmentRepo {
  addInstallment(row: Omit<InstallmentRow, 'id' | 'createdAt' | 'canceledAt' | 'paidCount' | 'paymentTxIds' | 'budgetMoves'>): Promise<InstallmentRow>;
  /** Mới nhất trước, gồm cả khoản đã huỷ. */
  listInstallments(userId: string): Promise<InstallmentRow[]>;
  getInstallment(userId: string, id: string): Promise<InstallmentRow | null>;
  /** Đổi `paidCount` từ `from` sang `to` chỉ khi còn đúng `from` và chưa huỷ; false nếu request khác đã ghi trước. */
  claimInstallmentPayments(userId: string, id: string, from: number, to: number): Promise<boolean>;
  setInstallmentPaymentTxIds(userId: string, id: string, txIds: string[]): Promise<void>;
  setInstallmentBudgetMoves(userId: string, id: string, moves: InstallmentRow['budgetMoves']): Promise<void>;
  /** Huỷ khi chưa huỷ; trả dòng sau khi huỷ, null nếu không có hoặc đã huỷ. */
  cancelInstallment(userId: string, id: string): Promise<InstallmentRow | null>;
}
