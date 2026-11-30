import {
  formatVND,
  INCOME_LABELS,
  isDefaultCategory,
  isFixedCost,
  isIncomeLabel,
  type CategoryKey,
  type IncomeLabelKey,
  type LabelSignal,
  type LabelSuggestion,
  type TransferDirection,
  type TransferLabelKey,
} from '@app/shared';
import type { TransactionRow } from '../data/types';
import { normalizeVN } from '../lib/text';
import { ruleCategory } from './categorize';

/**
 * Gợi ý nhãn cho một khoản chuyển / nhận tiền, ghép nhiều dấu hiệu có trọng số (tất định, không gọi mạng):
 * - counterparty: người này đã từng được gán nhãn gì (học từ chính lựa chọn của người dùng, mạnh nhất);
 * - note / name: từ khoá trong nội dung chuyển khoản hoặc tên người nhận (vd "tien phong", "EVN", "SHOPEE");
 * - time: khung giờ + số tiền (giờ ăn trưa và khoản cỡ một bữa → Ăn uống; giờ đi làm và khoản nhỏ → Di chuyển);
 * - recurring: số tiền gần bằng một khoản đã lặp lại các tháng trước quanh cùng ngày (tiền nhà, học phí…);
 * - payday / split (khoản thu): tiền về quanh ngày lương từ công ty → Lương; người từng được mình chuyển tiền ăn nay
 *   chuyển lại một khoản nhỏ → Được trả lại / chia tiền.
 * Điểm của mỗi nhãn là tổng trọng số; độ tin cậy theo điểm và độ chênh với nhãn thứ hai.
 */

export interface LabelInput {
  direction: TransferDirection;
  /** Tên người nhận / người gửi. */
  name: string;
  /** Khoá người nhận (lưu ở cột merchant), để khớp lịch sử. */
  counterpartyKey: string;
  amount: number;
  note: string;
  /** 'HH:MM' giờ VN. */
  time: string;
  today: string;
  payday: number;
  /** Danh mục chi người dùng đang có. */
  categories: { key: CategoryKey; label: string }[];
  /** Lịch sử (chi và thu) ~6 tháng. */
  history: TransactionRow[];
  /** Khoản nhận khớp một người đang nợ trong khoản chia nhóm (đối chiếu ở splitMatch). */
  debtMatch?: { decision: 'auto' | 'confirm'; reason: string } | null;
}

const norm = (s: string) => normalizeVN(s).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const hm = (h: number, m = 0) => h * 60 + m;

/** Khung giờ: [từ, tới), nhãn, khoảng tiền hợp lý, trọng số, tên khung. */
const TIME_RULES: { from: number; to: number; cat: CategoryKey; min: number; max: number; weight: number; name: string }[] = [
  { from: hm(6), to: hm(9, 30), cat: 'food', min: 15_000, max: 120_000, weight: 1.4, name: 'giờ ăn sáng' },
  { from: hm(10, 45), to: hm(13, 45), cat: 'food', min: 25_000, max: 250_000, weight: 1.8, name: 'giờ ăn trưa' },
  { from: hm(17, 30), to: hm(21, 30), cat: 'food', min: 40_000, max: 600_000, weight: 1.4, name: 'giờ ăn tối' },
  { from: hm(6, 30), to: hm(9), cat: 'transport', min: 10_000, max: 120_000, weight: 0.8, name: 'giờ đi làm' },
  { from: hm(16, 45), to: hm(19, 30), cat: 'transport', min: 10_000, max: 120_000, weight: 0.8, name: 'giờ tan làm' },
  { from: hm(21, 30), to: hm(24), cat: 'entertainment', min: 50_000, max: 1_000_000, weight: 0.6, name: 'buổi tối muộn' },
];

const INCOME_NOTE_RULES: { re: RegExp; label: IncomeLabelKey; what: string }[] = [
  { re: /\b(luong|salary|thuong|bonus|phu cap)\b/, label: 'income_salary', what: 'lương / thưởng' },
  { re: /\b(hoan tien|hoan lai|refund|cashback|hoan don|tra hang)\b/, label: 'income_refund', what: 'hoàn tiền' },
  { re: /\b(tra no|tra tien|tien an|tien com|chia tien|gop tien|tra lai|gui lai|tra ban|tien nuoc|tien xang)\b/, label: 'income_repay', what: 'trả lại / chia tiền' },
  { re: /\b(li xi|mung|qua|sinh nhat|cuoi|tet|bieu)\b/, label: 'income_gift', what: 'quà / lì xì' },
];
const RECURRING_MIN = 300_000;
const COMPANY = /\b(cong ty|cty|tnhh|co phan|jsc|corp|company|ltd|group)\b/;
const SHOP = /\b(shopee|lazada|tiki|tiktok|sendo|grab|be|momo|zalopay|vnpay)\b/;

export function labelText(key: TransferLabelKey, categories: { key: CategoryKey; label: string }[]): string {
  if (isIncomeLabel(key)) return INCOME_LABELS[key];
  return categories.find((c) => c.key === key)?.label ?? key;
}

export function suggestLabel(i: LabelInput): LabelSuggestion {
  const signals: LabelSignal[] = [];
  const txt = (k: TransferLabelKey) => labelText(k, i.categories);
  const allowed = new Set<string>(i.direction === 'out' ? i.categories.map((c) => c.key) : Object.keys(INCOME_LABELS));
  const add = (kind: LabelSignal['kind'], label: TransferLabelKey, weight: number, reason: string) => {
    if (allowed.has(label)) signals.push({ kind, label, labelText: txt(label), weight: Math.round(weight * 10) / 10, reason });
  };
  const sameDir = (t: TransactionRow) => (i.direction === 'in' ? t.isIncome : !t.isIncome);
  const key = norm(i.counterpartyKey);
  const note = norm(i.note);
  const name = norm(i.name);

  // 1. Người này đã từng được gán nhãn gì.
  const past = i.history.filter((t) => sameDir(t) && t.merchant && norm(t.merchant) === key);
  if (past.length > 0) {
    const count = new Map<TransferLabelKey, number>();
    for (const t of past) count.set(t.category, (count.get(t.category) ?? 0) + 1);
    const [top, n] = [...count.entries()].sort((a, b) => b[1] - a[1])[0]!;
    const share = n / past.length;
    const verb = i.direction === 'out' ? 'chuyển cho' : 'nhận từ';
    add(
      'counterparty',
      top,
      (3 + Math.min(n, 5) * 0.5) * share,
      n === past.length
        ? `Bạn đã ${verb} ${i.name} ${n} lần, lần nào cũng gán ${txt(top)}.`
        : `Bạn đã ${verb} ${i.name} ${past.length} lần, ${n} lần gán ${txt(top)}.`,
    );
  }

  if (i.direction === 'out') {
    // 2. Nội dung chuyển khoản và tên người nhận.
    const custom = i.categories.find((c) => !isDefaultCategory(c.key) && note && note.includes(norm(c.label)));
    if (custom) add('note', custom.key, 2.6, `Nội dung "${i.note.trim()}" trùng tên danh mục ${custom.label}.`);
    else {
      const byNote = note ? ruleCategory(note) : null;
      if (byNote) add('note', byNote, 2.6, `Nội dung "${i.note.trim()}" thường là khoản ${txt(byNote)}.`);
    }
    const byName = name ? ruleCategory(name) : null;
    if (byName) add('name', byName, 2, `Tên người nhận "${i.name}" thường thu tiền ${txt(byName)}.`);

    // 3. Khung giờ + số tiền.
    const t = minutes(i.time);
    for (const r of TIME_RULES) {
      if (t >= r.from && t < r.to && i.amount >= r.min && i.amount <= r.max) {
        add('time', r.cat, r.weight, `Chuyển lúc ${i.time}, ${r.name}, ${formatVND(i.amount)} cỡ một khoản ${txt(r.cat).toLowerCase()}.`);
      }
    }

    // 4. Khoản lặp lại hằng tháng (tiền nhà, học phí…): từ RECURRING_MIN trở lên, số tiền ±3%, ngày trong tháng ±3, ở ít
    //    nhất 2 tháng khác nhau. Khoản nhỏ lặp hằng tuần (góp cơm) không tính.
    const dom = Number(i.today.slice(8, 10));
    const similar = i.amount < RECURRING_MIN ? [] : i.history.filter(
      (h) => !h.isIncome && Math.abs(h.amount - i.amount) <= i.amount * 0.03 && Math.abs(Number(h.date.slice(8, 10)) - dom) <= 3 && h.date.slice(0, 7) !== i.today.slice(0, 7),
    );
    const months = new Set(similar.map((h) => h.date.slice(0, 7)));
    if (months.size >= 2) {
      const counts = new Map<CategoryKey, number>();
      for (const h of similar) counts.set(h.category, (counts.get(h.category) ?? 0) + 1);
      const [cat] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
      add('recurring', cat, isFixedCost(cat) ? 2.4 : 1.6, `Giống khoản ${formatVND(similar[0]!.amount)} quanh ngày ${String(dom).padStart(2, '0')} của ${months.size} tháng trước (${txt(cat)}).`);
    }
  } else {
    // Khoản thu: nội dung, công ty quanh ngày lương, sàn TMĐT hoàn tiền, người mình từng chuyển tiền ăn.
    if (i.debtMatch) add('split', 'income_repay', i.debtMatch.decision === 'auto' ? 4 : 2.4, i.debtMatch.reason);
    for (const r of INCOME_NOTE_RULES) if (note && r.re.test(note)) add('note', r.label, 2.6, `Nội dung "${i.note.trim()}" là ${r.what}.`);
    const dom = Number(i.today.slice(8, 10));
    const nearPayday = Math.min(Math.abs(dom - i.payday), 31 - Math.abs(dom - i.payday)) <= 2;
    if (COMPANY.test(name) && i.amount >= 3_000_000) add('payday', 'income_salary', nearPayday ? 2.6 : 1.6, nearPayday ? `Tiền về từ công ty quanh ngày lương (ngày ${i.payday}), ${formatVND(i.amount)}.` : `Tiền về từ công ty, ${formatVND(i.amount)}.`);
    else if (nearPayday && i.amount >= 5_000_000) add('payday', 'income_salary', 1.2, `Khoản lớn về quanh ngày lương (ngày ${i.payday}).`);
    if (SHOP.test(name)) add('name', 'income_refund', 2, `"${i.name}" là ví / sàn mua sắm, tiền về thường là hoàn tiền.`);
    // Chỉ chuyển khoản giữa người với người (khoá "TÊN · Ngân hàng •••• 1234"), không tính cửa hàng / sàn.
    const paidThem = SHOP.test(name) ? [] : i.history.filter((h) => !h.isIncome && h.merchant?.includes(' •••• ') && norm(h.merchant).startsWith(name) && name.length > 3);
    if (paidThem.length > 0 && i.amount <= 1_000_000) {
      const cat = paidThem[paidThem.length - 1]!.category;
      add('split', 'income_repay', 1.6, `Bạn từng chuyển cho ${i.name} khoản ${txt(cat).toLowerCase()}: có thể là trả lại phần chia.`);
    }
  }

  // Không có dấu hiệu nào: Khác / Thu khác, độ tin cậy thấp.
  if (signals.length === 0) {
    const fallback: TransferLabelKey = i.direction === 'out' ? 'other' : 'income_other';
    signals.push({ kind: 'default', label: fallback, labelText: txt(fallback), weight: 0.5, reason: 'Chưa có dấu hiệu rõ, tạm xếp vào nhóm khác. Bạn đổi nhãn thì lần sau Ví nhớ.' });
  }

  const score = new Map<TransferLabelKey, number>();
  for (const s of signals) score.set(s.label, (score.get(s.label) ?? 0) + s.weight);
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((s, [, v]) => s + v, 0);
  const [best, bestScore] = ranked[0]!;
  const second = ranked[1]?.[1] ?? 0;
  const confidence: LabelSuggestion['confidence'] = bestScore >= 3 && bestScore - second >= 1.5 ? 'high' : bestScore >= 1.5 && bestScore > second ? 'medium' : 'low';
  return {
    label: best,
    labelText: txt(best),
    confidence,
    score: Math.round((bestScore / total) * 100) / 100,
    signals: signals.sort((a, b) => (a.label === best ? -1 : 0) - (b.label === best ? -1 : 0) || b.weight - a.weight),
    alternatives: ranked.slice(1, 4).map(([label, v]) => ({ label, labelText: txt(label), score: Math.round((v / total) * 100) / 100 })),
    learned: signals.some((s) => s.kind === 'counterparty'),
  };
}
