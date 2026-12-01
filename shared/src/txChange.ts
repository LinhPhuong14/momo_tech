import type { CategoryKey, TxChangeCategory, TxChangeEdit, TxChangeItem } from './contract';

/**
 * Hàm thuần cho thẻ khoản chi trong chat, dùng chung ở API (câu trả lời, lúc ghi) và web (thẻ tính lại khi người dùng
 * đổi danh mục hay bỏ một dòng), để hai bên luôn ra cùng con số.
 */

export interface TxImpact {
  key: CategoryKey;
  label: string;
  limit: number | null;
  spentAfter: number;
  /** limit − spentAfter; null khi danh mục chưa đặt hạn mức; âm là vượt. */
  remainingAfter: number | null;
}

/** Ảnh hưởng tới từng danh mục khi bỏ `removed` và thêm `added`; danh mục không đổi số thì không có trong kết quả. */
export function txImpact(categories: TxChangeCategory[], removed: TxChangeItem[], added: TxChangeItem[]): TxImpact[] {
  const delta = new Map<CategoryKey, number>();
  for (const i of removed) delta.set(i.category, (delta.get(i.category) ?? 0) - i.amount);
  for (const i of added) delta.set(i.category, (delta.get(i.category) ?? 0) + i.amount);
  const out: TxImpact[] = [];
  for (const [key, d] of delta) {
    if (d === 0) continue;
    const c = categories.find((x) => x.key === key);
    const limit = c?.limit ?? null;
    const spentAfter = (c?.spent ?? 0) + d;
    out.push({ key, label: c?.label ?? key, limit, spentAfter, remainingAfter: limit === null ? null : limit - spentAfter });
  }
  return out;
}

/** Áp các chỉnh sửa trên thẻ (đổi danh mục, bỏ dòng) vào danh sách khoản sẽ ghi. Danh mục lạ thì giữ nguyên dòng cũ. */
export function applyTxEdits(items: TxChangeItem[], edits: TxChangeEdit[] | undefined, categories: TxChangeCategory[]): TxChangeItem[] {
  return items.flatMap((it, i) => {
    const e = edits?.find((x) => x.index === i);
    if (e?.skip) return [];
    const c = e?.category ? categories.find((x) => x.key === e.category) : undefined;
    return [c ? { ...it, category: c.key, label: c.label } : it];
  });
}
