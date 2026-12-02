import { isDefaultCategory, type CategorizeSource, type CategoryKey, type DefaultCategoryKey } from '@app/shared';
import { z } from 'zod';
import type { TransactionRow } from '../data/types';
import type { LlmGateway } from '../llm/gateway';
import { normalizeVN } from '../lib/text';
import { searchCatalog } from './catalogSearch';

/**
 * Gợi ý danh mục khi ghi chi, theo thứ tự:
 * 1. Luật từ khoá (tên nơi chi phổ biến, từ mô tả): tất định, không gọi mạng.
 * 2. Lịch sử của chính người dùng: nơi chi / mô tả này lần trước được xếp vào danh mục nào nhiều nhất.
 * 3. LLM, chỉ khi hai cách trên không đoán được và chỉ với MÔ TẢ đã bỏ tên nơi chi (BRIEF mục 4: không gửi merchant tới LLM).
 */

/** Từ khoá đã normalizeVN (không dấu, chữ thường). Khớp theo từ hoặc cụm từ. */
export const CATEGORY_RULES: Record<DefaultCategoryKey, string[]> = {
  food: [
    'highlands', 'highland', 'starbucks', 'phuc long', 'the coffee house', 'coffee house', 'cong ca phe', 'katinat', 'trung nguyen',
    'kfc', 'lotteria', 'mcdonald', 'jollibee', 'pizza', 'texas chicken', 'gong cha', 'tocotoco', 'koi the', 'mixue', 'bobapop',
    'grabfood', 'shopeefood', 'baemin', 'circle k', 'gs25', 'family mart', 'familymart', 'ministop', '7-eleven', '7 eleven',
    'ca phe', 'cafe', 'coffee', 'tra sua', 'tra da', 'banh mi', 'pho', 'bun', 'com', 'com tam', 'hu tieu', 'lau', 'nuong', 'an sang',
    'an trua', 'an toi', 'an vat', 'an uong', 'nha hang', 'quan an', 'tra chanh', 'sinh to', 'nuoc mia', 'kem', 'banh', 'che', 'xoi',
    'an', 'uong', 'di cho', 'bach hoa xanh', 'winmart', 'co.op', 'coopmart', 'big c', 'lotte mart', 'aeon', 'rau', 'thit', 'trai cay',
    // Đi chợ (QC 01/12 S5: "gạo 120k, cá 70k" bị xếp vào Khác)
    'gao', 'ca', 'ca loc', 'ca thu', 'tom', 'cua', 'muc', 'trung', 'thit heo', 'thit bo', 'thit ga', 'suon', 'rau cu', 'cu qua', 'hoa qua',
    // Ăn nhậu (QC 02/12 vòng 2: "đi nhậu hết 1 củ rưỡi" vào Khác)
    'nhau', 'di nhau', 'an nhau', 'bia', 'bia hoi', 'quan nhau',
    'dau hu', 'dau phu', 'dau an', 'nuoc mam', 'mam', 'gia vi', 'mi tom', 'mi goi', 'sua tuoi', 'sua chua', 'thuc pham', 'sieu thi', 'nguyen lieu',
  ],
  transport: [
    'grab', 'grabbike', 'grabcar', 'be bike', 'be car', 'xanh sm', 'gojek', 'taxi', 'mai linh', 'vinasun', 'xang', 'do xang', 'petrolimex',
    'gui xe', 've xe', 'xe buyt', 'xe bus', 'metro', 'tau', 'may bay', 've may bay', 'vietjet', 'vietnam airlines', 'bamboo',
    'bao duong xe', 'sua xe', 'rua xe', 'phi duong bo', 'vetc', 'epass', 'cau duong', 'giu xe',
    'thay nhot', 'nhot', 'thay dau xe', 'va xe', 'thay lop', 'lop xe',
  ],
  shopping: [
    'shopee', 'lazada', 'tiki', 'tiktok shop', 'sendo', 'uniqlo', 'zara', 'h&m', 'muji', 'miniso', 'guardian', 'hasaki',
    'watsons', 'the gioi di dong', 'dien may xanh', 'fpt shop', 'cellphones', 'quan ao', 'giay', 'giay dep', 'tui xach', 'my pham', 'son moi',
    'kem chong nang', 'sua rua mat', 'dien thoai', 'tai nghe', 'phu kien', 'do gia dung', 'mua sam', 'ao thun', 'ao khoac', 'vay dam',
    'ao', 'mua ao', 'mua quan', 'quan jean', 'qua tang', 'qua sinh nhat', 'mua qua', 'tu lanh', 'may giat', 'noi com', 'tivi', 'laptop',
    // Làm đẹp, chăm sóc cá nhân, đồ dùng nhà (QC 02/12: "mặt nạ 95k" bị xếp vào Khác)
    'mat na', 'mat na giay', 'mat na ngu', 'kem duong', 'kem duong am', 'serum', 'toner', 'nuoc tay trang', 'tay trang', 'tay te bao chet',
    'sua tam', 'dau goi', 'dau xa', 'sap vuot toc', 'nuoc hoa', 'phan nuoc', 'phan phu', 'kem nen', 'mascara', 'ke mat', 'chi ke may',
    'son duong', 'nuoc tay', 'son mong tay', 'lan khu mui', 'xit khu mui', 'kem danh rang', 'ban chai', 'ban chai danh rang',
    'nuoc suc mieng', 'dao cao rau', 'bang ve sinh', 'khan giay', 'giay ve sinh', 'khan uot', 'bim', 'ta giay', 'nuoc giat', 'nuoc xa vai',
    'nuoc rua chen', 'nuoc lau san', 'do dung', 'chen bat', 'noi chao', 'chan ga', 'goi om', 'goi nam', 'rem cua', 'den ngu', 'sac du phong', 'cap sac',
    'op lung', 'chuot may tinh', 'ban phim', 'loa bluetooth', 'dong ho', 'kinh mat', 'mu bao hiem', 'balo', 'vi da', 'tat chan', 'do lot', 'dep le', 'sandal', 'mua sach', 'sach vo', 'but bi',
  ],
  entertainment: [
    'cgv', 'lotte cinema', 'galaxy', 'bhd', 'beta cinema', 'netflix', 'spotify', 'youtube premium', 'steam', 'playstation',
    'karaoke', 'bida', 'xem phim', 'phim', 'concert', 've xem', 'game', 'du lich', 'khach san', 'homestay', 'agoda', 'booking',
    'gym', 'yoga', 'be boi', 'di boi', 'bar', 'pub', 'bowling', 'cau long', 'tennis', 'san bong', 'da bong', 'bi a',
    'khu vui choi', 'cong vien', 'bao tang', 'trien lam', 'ca nhac', 'nghe nhac', 'live show',
  ],
  bills: [
    'evn', 'tien dien', 'dien', 'tien nuoc', 'nuoc sinh hoat', 'sawaco', 'internet', 'wifi', 'fpt telecom', 'vnpt', 'viettel',
    'mobifone', 'vinaphone', 'cuoc dien thoai', 'nap tien dien thoai', 'tien nha', 'thue nha', 'phong tro', 'tien phong', 'tien dien thoai', 'cuoc di dong', 'goi cuoc', 'nap the',
    'phi quan ly', 'chung cu', 'hoc phi', 'bao hiem', 'tra gop', 'gas', 'tro', 'tien tro', 'nha tro', 'thue tro',
  ],
  other: ['tu thien', 'mung cuoi', 'dam cuoi', 'sinh nhat', 'hieu hy', 'cat toc', 'giat ui', 'thuoc', 'nha thuoc', 'kham benh'],
};

/** Cụm dài hơn khớp trước ("tra sua" thắng "tra"). */
const RULE_LIST = (Object.entries(CATEGORY_RULES) as [DefaultCategoryKey, string[]][])
  .flatMap(([key, words]) => words.map((w) => ({ key, w, re: new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`) })))
  .sort((a, b) => b.w.length - a.w.length);

export function ruleCategory(text: string): DefaultCategoryKey | null {
  const n = normalizeVN(text);
  if (!n) return null;
  return RULE_LIST.find((r) => r.re.test(n))?.key ?? null;
}

const normKey = (s: string | null | undefined) => normalizeVN(s ?? '').replace(/[^a-z0-9 ]/g, '').trim();

/** Danh mục người dùng hay dùng nhất cho đúng nơi chi (hoặc mô tả) này; cần ≥ 1 lần trùng khớp. */
export function historyCategory(txns: TransactionRow[], merchant: string | undefined, description: string | undefined, allowed: Set<string>): CategoryKey | null {
  const m = normKey(merchant);
  const d = normKey(description);
  if (!m && !d) return null;
  const count = new Map<CategoryKey, number>();
  for (const t of txns) {
    if (t.isIncome || !allowed.has(t.category)) continue;
    const hit = (m && normKey(t.merchant) === m) || (!m && d && normKey(t.description) === d);
    if (hit) count.set(t.category, (count.get(t.category) ?? 0) + 1);
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}

/** Bỏ tên nơi chi khỏi mô tả trước khi gửi LLM. */
export function stripMerchant(description: string, merchant: string | undefined): string {
  let out = description;
  if (merchant?.trim()) {
    const esc = merchant.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(esc, 'gi'), ' ');
  }
  return out.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, ' ').replace(/\d{6,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export async function llmCategory(llm: LlmGateway, description: string, categories: { key: CategoryKey; label: string }[], timeoutMs = 1500): Promise<CategoryKey | null> {
  if (llm.providerName === 'mock' || description.length < 2) return null;
  const keys = categories.map((c) => c.key);
  try {
    const { data } = await Promise.race([
      llm.completeJson<{ category?: string }>({
        tag: 'categorize',
        tier: 'fast',
        system: `Xếp một khoản chi vào đúng một danh mục. Danh mục: ${categories.map((c) => `${c.key} = ${c.label}`).join('; ')}. Trả JSON {"category": "<key>"} hoặc {"category": null} nếu không chắc.`,
        messages: [{ role: 'user', content: description }],
        maxTokens: 40,
        temperature: 0,
        mock: () => '{"category":null}',
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
    ]);
    const parsed = z.object({ category: z.string().nullable().optional() }).safeParse(data);
    const c = parsed.success ? parsed.data.category : null;
    return c && keys.includes(c as CategoryKey) ? (c as CategoryKey) : null;
  } catch {
    return null;
  }
}

export interface CategorizeInput {
  merchant?: string;
  description?: string;
  /** Danh mục người dùng đang có (mặc định + tự tạo). */
  categories: { key: CategoryKey; label: string }[];
  /** Lịch sử giao dịch gần đây của chính người dùng. */
  history: TransactionRow[];
  llm?: LlmGateway;
}

/**
 * Món có trong danh sách món mẫu: sản phẩm → Mua sắm, món ăn/đi chợ → Ăn uống. Chỉ nhận khi danh sách khớp đủ mọi từ của
 * cụm (sau khi bỏ từ đệm), tránh "mặt nạ" khớp bừa một món chỉ chung chữ "na".
 */
export function catalogCategory(description: string): DefaultCategoryKey | null {
  const phrase = normalizeVN(description)
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(mua|an|uong|vua|da|moi|minh|toi|cai|chiec|mot|hop|chai|lo|tuyp|ly|coc|cho|tien|het|mat|ghi|lai|nhe|di|k|nghin|ngan|trieu|tr|d|dong)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (phrase.length < 2) return null;
  const words = phrase.split(' ');
  const hit = searchCatalog({ q: phrase, pageSize: 1 }).hits[0];
  if (!hit || !words.every((w) => hit.matched.includes(w))) return null;
  // Một từ đơn ("dầu") quá dễ khớp nhầm: chỉ nhận khi tên món bắt đầu bằng đúng từ đó
  if (words.length < 2 && !normalizeVN(hit.item.name).startsWith(phrase)) return null;
  return hit.item.type === 'product' ? 'shopping' : 'food';
}

export async function categorize(i: CategorizeInput): Promise<{ category: CategoryKey | null; source: CategorizeSource | null }> {
  const allowed = new Set<string>(i.categories.map((c) => c.key));
  const fromHistory = historyCategory(i.history, i.merchant, i.description, allowed);
  // Lịch sử của chính người dùng thắng luật chung khi trùng đúng nơi chi (họ đã chọn danh mục này trước đó).
  if (fromHistory && i.merchant?.trim()) return { category: fromHistory, source: 'history' };
  // Danh mục tự tạo có tên trùng mô tả ("Thú cưng" ↔ "thức ăn thú cưng").
  const text = `${i.merchant ?? ''} ${i.description ?? ''}`;
  const n = normalizeVN(text);
  const custom = i.categories.find((c) => !isDefaultCategory(c.key) && n.includes(normalizeVN(c.label)));
  if (custom) return { category: custom.key, source: 'rule' };
  const rule = ruleCategory(text);
  if (rule && allowed.has(rule)) return { category: rule, source: 'rule' };
  if (fromHistory) return { category: fromHistory, source: 'history' };
  const fromCatalog = catalogCategory(i.description ?? '');
  if (fromCatalog && allowed.has(fromCatalog)) return { category: fromCatalog, source: 'rule' };
  if (i.llm && i.description) {
    const c = await llmCategory(i.llm, stripMerchant(i.description, i.merchant), i.categories);
    if (c) return { category: c, source: 'llm' };
  }
  return { category: null, source: null };
}
