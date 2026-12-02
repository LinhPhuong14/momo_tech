import type { CategoryKey, SplitDraft } from '@app/shared';

/** Link tới các màn có tham số; để chung một chỗ cho Tổng quan, tái phân bổ, gợi ý và AppShell. */
export const reallocationHref = (category: CategoryKey) => `/reallocation?category=${encodeURIComponent(category)}`;

export const suggestionsHref = (category: CategoryKey, budget?: number) =>
  `/suggestions?category=${encodeURIComponent(category)}${budget !== undefined ? `&budget=${budget}` : ''}`;

/** Màn Chia tiền nhóm mở sẵn form tạo, điền tên, tổng và từng người (bản nháp từ chat). `m` = "Tên:số|Tên:số". */
export const splitDraftHref = (d: SplitDraft) =>
  `/splits?${new URLSearchParams({
    new: '1',
    title: d.title,
    total: String(d.total),
    m: d.members.map((x) => `${x.name.replace(/[:|]/g, ' ')}:${x.amount}`).join('|'),
    // Chia từ khoản chi đã ghi (#14): gửi kèm để khoản chi gốc giảm còn phần của mình khi tạo
    ...(d.transaction_id ? { tx: d.transaction_id } : {}),
  })}`;

/** Đọc lại danh sách người từ `m` của splitDraftHref; sai định dạng thì bỏ dòng đó. */
export function splitDraftMembers(m: string | null): { name: string; amount: number }[] {
  if (!m) return [];
  return m
    .split('|')
    .slice(0, 40)
    .flatMap((part) => {
      const i = part.lastIndexOf(':');
      const name = part.slice(0, i).trim().slice(0, 40);
      const amount = Number(part.slice(i + 1));
      return i > 0 && name && Number.isInteger(amount) && amount > 0 ? [{ name, amount }] : [];
    });
}
