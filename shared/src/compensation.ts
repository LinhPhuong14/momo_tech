import { isFixedCost } from './mood';

/**
 * Bù phần vượt (Linh 02/12, chọn luật của trợ lý mua sắm): khi một vài mục chi vượt ngân sách, lấy từ các mục khác theo thứ tự
 * - mục ưu tiên thấp (dự phòng) trước, mục ưu tiên cao (3) chỉ dùng khi không còn nguồn khác;
 * - cùng mức ưu tiên thì mục dư nhiều trước;
 * - mỗi mục chỉ bớt phần dư sau khi đã chừa đủ cho các ngày còn lại theo nhịp chi của chính mục đó, tức ngân sách trừ dự báo
 *   tới cuối tháng (dự báo = đã chi + nhịp chi × số ngày còn lại), làm tròn xuống 1.000đ;
 * - không lấy từ hóa đơn cố định. Phần vượt làm tròn lên 1.000đ.
 * Dùng chung cho màn Mô phỏng, câu giải thích của trợ lý (/simulate/explain) và kế hoạch mua sắm trong chat, để mọi nơi cùng số.
 */
export interface CompensationCategory {
  label: string;
  /** Khoá mục chi nếu có; hóa đơn cố định không bị lấy để bù. */
  key?: string;
  limit: number | null;
  /** Dự báo chi tới cuối tháng (theo kịch bản nếu có). */
  projected: number;
  /** Mức ưu tiên 1 (dự phòng) đến 3 (cao). Thiếu thì coi là 2. */
  priority?: 1 | 2 | 3;
}

export interface CompensationPlan {
  /** Mục vượt và số vượt, vượt nhiều trước. */
  over: { label: string; amount: number }[];
  /** Mục nên bớt và số nên bớt, theo thứ tự lấy. */
  cuts: { label: string; key?: string; amount: number }[];
  /** Phần vượt không bù được vì các mục khác không đủ dư; 0 khi bù đủ. */
  shortfall: number;
}

export interface CompensationOptions {
  /** Chỉ lấy từ một mục bớt được trọn phần vượt (câu "chuyển X từ A sang" trong chat). Không có mục nào đủ thì không bớt. */
  single?: boolean;
}

const floor1k = (v: number) => Math.floor(v / 1000) * 1000;
const ceil1k = (v: number) => Math.ceil(v / 1000) * 1000;

/** Các mục bớt được, theo thứ tự lấy. */
export function compensationDonors(categories: CompensationCategory[]): { label: string; key?: string; room: number; priority: number }[] {
  const room = categories
    .filter((c) => c.limit !== null && c.limit > 0 && !(c.key && isFixedCost(c.key)))
    .map((c) => ({ label: c.label, key: c.key, room: floor1k(c.limit! - c.projected), priority: c.priority ?? 2 }))
    .filter((c) => c.room > 0);
  const preferred = room.filter((c) => c.priority < 3);
  return (preferred.length > 0 ? preferred : room).sort((a, b) => a.priority - b.priority || b.room - a.room);
}

export function compensationPlan(categories: CompensationCategory[], opts: CompensationOptions = {}): CompensationPlan {
  const rows = categories.filter((c) => c.limit !== null && c.limit > 0);
  const over = rows
    .filter((c) => c.projected > c.limit!)
    .map((c) => ({ label: c.label, amount: ceil1k(c.projected - c.limit!) }))
    .sort((a, b) => b.amount - a.amount);
  let need = over.reduce((s, o) => s + o.amount, 0);
  if (need === 0) return { over, cuts: [], shortfall: 0 };
  const donors = compensationDonors(rows);
  const cuts: CompensationPlan['cuts'] = [];
  if (opts.single) {
    const d = donors.find((x) => x.room >= need);
    if (d) {
      cuts.push({ label: d.label, ...(d.key ? { key: d.key } : {}), amount: need });
      need = 0;
    }
    return { over, cuts, shortfall: need };
  }
  for (const d of donors) {
    if (need <= 0) break;
    const take = Math.min(d.room, need);
    cuts.push({ label: d.label, ...(d.key ? { key: d.key } : {}), amount: take });
    need -= take;
  }
  return { over, cuts, shortfall: Math.max(0, need) };
}

export interface TotalCutPlan {
  /** Phần cả tháng vượt ngân sách (làm tròn lên 1.000đ): tổng cần bớt. */
  need: number;
  /** Bớt ở các mục còn dư, cộng lại không quá `need`. */
  cuts: { label: string; key?: string; amount: number }[];
  /** need − tổng cuts: phần còn phải bớt ở chính mục vượt (hoặc khoản vừa thêm). */
  rest: number;
  /** Mục vượt nhiều nhất, nơi nên bớt phần `rest`; null nếu không mục nào vượt. */
  restAt: string | null;
}

/**
 * Cách bù tính trên cùng một cơ sở với "cả tháng vượt X" (QC 02/12 vòng 7, G3): trước đây câu nói "vượt 688.000đ" rồi
 * "bớt 450.000đ vẫn còn thiếu 555.000đ" vì phần thiếu lấy tổng phần vượt từng mục, khác với phần vượt của cả tháng.
 * Ở đây cần bớt đúng `need`; các mục còn dư góp trước, phần còn lại (`rest`) bớt ở mục vượt nhiều nhất, nên cuts + rest = need.
 * Cả tháng không vượt (endBalance ≥ 0 hoặc chưa đặt ngân sách) thì null.
 */
export function totalCutPlan(categories: CompensationCategory[], endBalance: number | null): TotalCutPlan | null {
  if (endBalance === null || endBalance >= 0) return null;
  const need = ceil1k(-endBalance);
  const rows = categories.filter((c) => c.limit !== null && c.limit > 0);
  const top = rows.filter((c) => c.projected > c.limit!).sort((a, b) => b.projected - b.limit! - (a.projected - a.limit!))[0];
  const cuts: TotalCutPlan['cuts'] = [];
  let left = need;
  for (const d of compensationDonors(rows)) {
    if (left <= 0) break;
    const take = Math.min(d.room, left);
    cuts.push({ label: d.label, ...(d.key ? { key: d.key } : {}), amount: take });
    left -= take;
  }
  return { need, cuts, rest: Math.max(0, left), restAt: top?.label ?? null };
}
