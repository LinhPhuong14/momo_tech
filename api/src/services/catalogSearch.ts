import catalog from '../data/catalog.json' with { type: 'json' };
import { normalizeVN } from '../lib/text';

/**
 * Tìm kiếm catalog mẫu (~5.000 mục): chỉ mục ngược dựng một lần khi nạp module, chấm điểm BM25F (tên nặng nhất,
 * rồi từ khoá, danh mục, mô tả), hiểu tiếng Việt gõ không dấu, khớp cụm hai âm tiết ("com tam" khác "tam"), mở rộng
 * tiền tố khi gõ dở ("tai ng" → "tai nghe"), lọc theo loại / giá / sàn / đánh giá / còn hàng, sắp xếp nhiều kiểu,
 * thống kê nhóm (facet) trên toàn bộ kết quả và phân trang. Thuần, tất định, không I/O: một truy vấn vài ms.
 */

export type CatalogType = 'food' | 'grocery' | 'product';
export type PlatformKey = 'grabfood' | 'shopeefood' | 'shopee' | 'tiktokshop' | 'lazada';

export interface CatalogItem {
  id: string;
  object: 'catalog_item';
  type: CatalogType;
  base: string;
  name: string;
  description: string;
  category: { key: string; label: string };
  seller: { id: string; name: string };
  price: { min: number; max: number; currency: 'VND'; display: string };
  unit: string;
  platform: { key: PlatformKey; name: string };
  deeplink: string;
  media: { thumbnail_url: string; alt: string };
  rating: { average: number | null; count: number };
  tags: string[];
  keywords: string[];
  attributes: Record<string, string | number | boolean>;
  availability: { in_stock: boolean; delivery_minutes: number | null };
  sample: true;
  verified: false;
}

export interface CatalogCombo {
  id: string;
  object: 'catalog_combo';
  type: 'combo';
  name: string;
  description: string;
  media: { thumbnail_url: string; alt: string };
  platform: { key: PlatformKey; name: string };
  items: { product_id: string; price: number }[];
  keywords: string[];
  tags: string[];
  sample: true;
  verified: false;
}

const DATA = catalog as unknown as { data: CatalogItem[]; combos: CatalogCombo[]; api_version: string };
export const ITEMS: readonly CatalogItem[] = DATA.data;
export const COMBOS: readonly CatalogCombo[] = DATA.combos;
const BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
export const itemById = (id: string): CatalogItem | undefined => BY_ID.get(id);
export const CATALOG_VERSION = DATA.api_version;

/** "(2 người)" ở cuối tên combo (bản cũ ghi "(3 món)" là số nguyên liệu): bỏ đi khi lấy tên món hay nhóm combo. */
export const COMBO_SUFFIX = /\s*\(\d+ (món|người)\)\s*$/u;

/** Người dùng nói không ăn cay (câu đã bỏ dấu): "không ăn cay", "ko cay", "ít cay", "sợ cay". */
export const NOT_SPICY = /\b(khong (an )?cay|ko (an )?cay|k (an )?cay|it cay|so cay)\b/;
/** Chữ "cay" đứng riêng (không tính "trái cây"). */
const SPICY_WORD = /(?<!trai )\bcay\b/;
/**
 * Món có vị cay: thuộc tính spicy, hoặc tên / từ khoá có chữ "cay" (kể cả "ít cay", "cay vừa", bún bò Huế). Người
 * không ăn cay thì bỏ hết các món này, "ít cay" vẫn là cay (QC 02/12).
 */
const SPICY_IDS = new Set(
  ITEMS.filter((i) => i.attributes.spicy === true || SPICY_WORD.test(normalizeVN(i.name)) || i.keywords.some((k) => SPICY_WORD.test(k))).map((i) => i.id),
);
export const isSpicy = (i: CatalogItem): boolean => SPICY_IDS.has(i.id);

export type SortKey = 'relevance' | 'price_asc' | 'price_desc' | 'rating' | 'popular' | 'budget_fit';

export interface SearchParams {
  q?: string;
  types?: CatalogType[];
  /** Giá tối đa của món (price.max) không vượt mức này: "vừa ngân sách". */
  maxPrice?: number;
  minPrice?: number;
  platforms?: PlatformKey[];
  categories?: string[];
  minRating?: number;
  inStockOnly?: boolean;
  sort?: SortKey;
  page?: number;
  pageSize?: number;
  /** Chỉ lấy món tốt nhất của mỗi món gốc (tránh 5 biến thể của cùng một món phở). */
  diverse?: boolean;
  /** Bỏ phần ăn nhóm (combo 2 người…) khi người dùng không nhắc tới nhóm. */
  singlePortion?: boolean;
  /** Bỏ món cay (isSpicy). Bỏ trống thì tự đọc từ q ("không ăn cay"). */
  notSpicy?: boolean;
}

export interface SearchHit {
  item: CatalogItem;
  /** Điểm xếp hạng: số từ truy vấn khớp × 100 + BM25F. */
  score: number;
  /** Riêng phần BM25F (độ khớp trong các trường). */
  relevance: number;
  /** Các từ truy vấn khớp với món này (để giải thích và tô đậm). */
  matched: string[];
}

export interface Facet {
  key: string;
  label: string;
  count: number;
}

export interface SearchResult {
  object: 'list';
  query: { q: string; terms: string[]; expanded: Record<string, string[]> };
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
  took_ms: number;
  facets: { type: Facet[]; platform: Facet[]; category: Facet[]; price: Facet[] };
  hits: SearchHit[];
}

// ───── Phân tách từ ─────

/** Từ đệm trong câu hỏi thường gặp, không mang nghĩa tìm kiếm. */
const STOP = new Set(
  'an gi uong mua nen hom nay toi minh ban voi duoi tren khoang tam muon can tim cho co khong nao the la va hay di nhe a oi thi de ngan sach tien k nghin ngan dong tr trieu vnd goi y re ngon mot cai cac nhung thuc don ke hoach plan len lap bua sang trua chieu xe sao lai may nay mon nguoi giup danh sach'.split(' '),
);

function tokens(text: string): string[] {
  return normalizeVN(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
}

/** Âm tiết giữ dấu ("phở" khác "phô"), đánh dấu bằng tiền tố "~" trong chỉ mục. */
function accentTerms(text: string): string[] {
  return text
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0 && normalizeVN(w) !== w)
    .map((w) => `~${w}`);
}

/** Âm tiết + cụm hai âm tiết liền nhau (khớp "com tam", "tai nghe" chính xác hơn từng chữ). */
function terms(text: string, dropStop: boolean): string[] {
  const t = tokens(text).filter((w) => !/^\d+[a-z]*$/.test(w));
  const out: string[] = [];
  for (let i = 0; i < t.length; i++) {
    if (!dropStop || !STOP.has(t[i]!)) out.push(t[i]!);
    if (i + 1 < t.length) out.push(`${t[i]} ${t[i + 1]}`);
  }
  return out;
}

// ───── Chỉ mục ngược (BM25F) ─────

const FIELDS: { get: (i: CatalogItem) => string; w: number }[] = [
  { get: (i) => i.name, w: 3 },
  { get: (i) => i.keywords.join(' . '), w: 2.2 },
  { get: (i) => `${i.category.label} . ${i.tags.join(' . ')}`, w: 1.3 },
  { get: (i) => `${i.description} . ${i.platform.name} . ${i.unit}`, w: 0.6 },
];

const postings = new Map<string, Map<number, number>>(); // term → (docIdx → tf có trọng số)
const docLen = new Float64Array(ITEMS.length);
ITEMS.forEach((item, d) => {
  let len = 0;
  for (const f of FIELDS) {
    for (const term of [...terms(f.get(item), false), ...accentTerms(f.get(item))]) {
      let p = postings.get(term);
      if (!p) postings.set(term, (p = new Map()));
      p.set(d, (p.get(d) ?? 0) + f.w);
      len += f.w;
    }
  }
  docLen[d] = len;
});
const N = ITEMS.length;
const avgLen = docLen.reduce((a, b) => a + b, 0) / Math.max(1, N);
const VOCAB = [...postings.keys()].filter((t) => !t.includes(' ') && !t.startsWith('~')).sort();
const idf = (df: number) => Math.log(1 + (N - df + 0.5) / (df + 0.5));
const K1 = 1.2;
const B = 0.75;

/** Từ chưa có trong chỉ mục: mở rộng theo tiền tố (gõ dở), tối đa 6 từ, trọng số thấp hơn. */
function expand(term: string): string[] {
  if (term.includes(' ') || term.length < 2 || postings.has(term)) return [];
  const out: string[] = [];
  let lo = 0;
  let hi = VOCAB.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (VOCAB[mid]! < term) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < VOCAB.length && out.length < 6 && VOCAB[i]!.startsWith(term); i++) out.push(VOCAB[i]!);
  return out;
}

// ───── Lọc, xếp, facet ─────

const PRICE_BUCKETS: { key: string; label: string; max: number }[] = [
  { key: 'lt50k', label: 'Dưới 50k', max: 50_000 },
  { key: '50_100k', label: '50k đến 100k', max: 100_000 },
  { key: '100_200k', label: '100k đến 200k', max: 200_000 },
  { key: '200_500k', label: '200k đến 500k', max: 500_000 },
  { key: 'gt500k', label: 'Trên 500k', max: Infinity },
];
const TYPE_LABEL: Record<CatalogType, string> = { food: 'Món ăn', grocery: 'Đi chợ', product: 'Mua sắm' };

function bucketOf(price: number) {
  return PRICE_BUCKETS.find((b) => price <= b.max)!;
}

function facetList(counts: Map<string, number>, label: (k: string) => string): Facet[] {
  return [...counts.entries()].map(([key, count]) => ({ key, label: label(key), count })).sort((a, b) => b.count - a.count);
}

export function searchCatalog(p: SearchParams): SearchResult {
  const t0 = performance.now();
  const q = (p.q ?? '').slice(0, 200);
  const notSpicy = p.notSpicy ?? NOT_SPICY.test(normalizeVN(q));
  // "không ăn cay": chữ "cay" là điều kiện loại, không phải từ cần tìm (trước đây làm món cay xếp lên đầu)
  const qTerms = [...new Set(terms(q, true))].filter((t) => !notSpicy || !SPICY_WORD.test(t));
  const expanded: Record<string, string[]> = {};
  const weighted: { term: string; w: number; shown: string }[] = [];
  // Gõ có dấu: từ đúng dấu nặng gấp ba bản bỏ dấu, nên "phở" không bị "phô mai" chen lên
  const accents = new Set(accentTerms(q).filter((t) => postings.has(t)));
  for (const a of accents) weighted.push({ term: a, w: 1.5, shown: normalizeVN(a.slice(1)) });
  for (const term of qTerms) {
    const accented = [...accents].some((a) => normalizeVN(a.slice(1)) === term);
    if (postings.has(term)) weighted.push({ term, w: term.includes(' ') ? 1.6 : accented ? 0.5 : 1, shown: term });
    else {
      const ex = expand(term);
      if (ex.length) expanded[term] = ex;
      for (const e of ex) weighted.push({ term: e, w: 0.6, shown: term });
    }
  }

  // Điểm BM25F cho mọi tài liệu có ít nhất một từ khớp
  const scores = new Map<number, { s: number; m: Set<string> }>();
  for (const { term, w, shown } of weighted) {
    const post = postings.get(term)!;
    const termIdf = idf(post.size);
    for (const [d, tf] of post) {
      const norm = tf * (K1 + 1) / (tf + K1 * (1 - B + (B * docLen[d]!) / avgLen));
      const e = scores.get(d) ?? { s: 0, m: new Set<string>() };
      e.s += w * termIdf * norm;
      e.m.add(shown);
      scores.set(d, e);
    }
  }

  const textual = weighted.length > 0;
  const want = (i: CatalogItem) =>
    (!p.types?.length || p.types.includes(i.type)) &&
    (p.maxPrice === undefined || i.price.max <= p.maxPrice) &&
    (p.minPrice === undefined || i.price.min >= p.minPrice) &&
    (!p.platforms?.length || p.platforms.includes(i.platform.key)) &&
    (!p.categories?.length || p.categories.includes(i.category.key)) &&
    (p.minRating === undefined || (i.rating.average ?? 0) >= p.minRating) &&
    (!p.inStockOnly || i.availability.in_stock) &&
    (!p.singlePortion || i.attributes.portion === undefined || i.attributes.portion === 1) &&
    (!notSpicy || !isSpicy(i));

  let hits: SearchHit[] = [];
  if (textual) {
    // Món khớp nhiều từ truy vấn hơn luôn đứng trước (coverage), rồi mới tới điểm BM25
    for (const [d, e] of scores) {
      const item = ITEMS[d]!;
      if (want(item)) hits.push({ item, score: e.s + e.m.size * 100, relevance: e.s, matched: [...e.m] });
    }
  } else {
    hits = ITEMS.filter(want).map((item) => ({ item, score: 0, relevance: 0, matched: [] }));
  }

  const rating = (i: CatalogItem) => i.rating.average ?? 0;
  // Bậc liên quan: khớp nhiều từ truy vấn hơn trước; cùng số từ thì chia 5 bậc theo BM25 so với món khớp nhất,
  // nên khớp ở tên/từ khoá đứng trên khớp chỉ ở tên danh mục ("phở" trong "Bún, phở, mì")
  const top = hits.reduce((m, h) => Math.max(m, h.relevance), 0);
  const tier = (h: SearchHit) => h.matched.length * 10 + (top > 0 ? Math.floor((h.relevance / top) * 4.999) : 0);
  const sort = p.sort ?? (textual ? 'relevance' : p.maxPrice !== undefined ? 'budget_fit' : 'popular');
  const cmp: Record<SortKey, (a: SearchHit, b: SearchHit) => number> = {
    relevance: (a, b) => b.score - a.score || rating(b.item) - rating(a.item) || a.item.id.localeCompare(b.item.id),
    price_asc: (a, b) => a.item.price.max - b.item.price.max || b.score - a.score || a.item.id.localeCompare(b.item.id),
    price_desc: (a, b) => b.item.price.max - a.item.price.max || b.score - a.score || a.item.id.localeCompare(b.item.id),
    rating: (a, b) => rating(b.item) - rating(a.item) || b.item.rating.count - a.item.rating.count || a.item.id.localeCompare(b.item.id),
    popular: (a, b) => b.item.rating.count - a.item.rating.count || a.item.id.localeCompare(b.item.id),
    // Gần ngân sách nhất (tận dụng mà không vượt), ưu tiên điểm khớp nếu có, rồi đánh giá
    budget_fit: (a, b) =>
      // trong cùng bậc liên quan thì tận dụng ngân sách nhiều nhất
      tier(b) - tier(a) ||
      b.item.price.max - a.item.price.max ||
      rating(b.item) - rating(a.item) ||
      a.item.id.localeCompare(b.item.id),
  };
  hits.sort(cmp[sort]);

  if (p.diverse && sort === 'budget_fit') {
    // Mỗi món gốc lấy biến thể giá ở giữa trong các quán khớp, giữ thứ tự món theo độ tận dụng ngân sách. Trước đây lấy
    // biến thể đắt nhất dưới mức nên giá tối đa luôn sát đúng mức người dùng nêu, trông như giá co giãn theo ngân sách
    // (Linh 02/12: cùng "Bánh mì thịt nướng" ra 35k–70k khi nêu 1tr, 33k–66k khi nêu 66k).
    const byBase = new Map<string, SearchHit[]>();
    for (const h of hits) byBase.set(h.item.base, [...(byBase.get(h.item.base) ?? []), h]);
    const seen = new Set<string>();
    hits = hits.flatMap((h) => {
      if (seen.has(h.item.base)) return [];
      seen.add(h.item.base);
      const same = byBase.get(h.item.base)!;
      // cùng bậc liên quan với biến thể đứng đầu, rồi lấy giá ở giữa
      const peers = same.filter((x) => tier(x) === tier(h)).sort((a, b) => a.item.price.max - b.item.price.max || a.item.id.localeCompare(b.item.id));
      return [peers[Math.floor((peers.length - 1) / 2)]!];
    });
  } else if (p.diverse) {
    const seen = new Set<string>();
    hits = hits.filter((h) => (seen.has(h.item.base) ? false : (seen.add(h.item.base), true)));
  }

  // Facet trên toàn bộ kết quả đã lọc (trước phân trang)
  const fType = new Map<string, number>();
  const fPlat = new Map<string, number>();
  const fCat = new Map<string, number>();
  const fPrice = new Map<string, number>();
  const catLabel = new Map<string, string>();
  const platLabel = new Map<string, string>();
  for (const { item } of hits) {
    fType.set(item.type, (fType.get(item.type) ?? 0) + 1);
    fPlat.set(item.platform.key, (fPlat.get(item.platform.key) ?? 0) + 1);
    platLabel.set(item.platform.key, item.platform.name);
    fCat.set(item.category.key, (fCat.get(item.category.key) ?? 0) + 1);
    catLabel.set(item.category.key, item.category.label);
    const b = bucketOf(item.price.max);
    fPrice.set(b.key, (fPrice.get(b.key) ?? 0) + 1);
  }

  const pageSize = Math.min(50, Math.max(1, p.pageSize ?? 20));
  const page = Math.max(1, p.page ?? 1);
  const total = hits.length;
  const pageHits = hits.slice((page - 1) * pageSize, page * pageSize);

  return {
    object: 'list',
    query: { q, terms: qTerms, expanded },
    total,
    page,
    page_size: pageSize,
    has_more: page * pageSize < total,
    took_ms: Math.round((performance.now() - t0) * 100) / 100,
    facets: {
      type: facetList(fType, (k) => TYPE_LABEL[k as CatalogType] ?? k),
      platform: facetList(fPlat, (k) => platLabel.get(k) ?? k),
      category: facetList(fCat, (k) => catLabel.get(k) ?? k),
      price: PRICE_BUCKETS.filter((b) => fPrice.has(b.key)).map((b) => ({ key: b.key, label: b.label, count: fPrice.get(b.key)! })),
    },
    hits: pageHits,
  };
}

/** Combo đi chợ vừa ngân sách, xếp theo độ khớp từ khoá rồi tận dụng ngân sách nhiều nhất. */
export function searchCombos(budget: number, text = ''): { combo: CatalogCombo; total: number; parts: CatalogItem[] }[] {
  const t = normalizeVN(text);
  // "bữa cơm 3 món": ưu tiên combo đủ số món người dùng nói (trước đây chọn combo đắt nhất vừa ngân sách, chỉ 2 món)
  const want = /\b(\d|hai|ba|bon|nam)\s+mon\b/.exec(t);
  const num = (w: string) => ({ hai: 2, ba: 3, bon: 4, nam: 5 } as Record<string, number>)[w] ?? Number(w);
  const minItems = want ? num(want[1]!) : 0;
  // "đi chợ cho 3 người": ưu tiên combo đủ khẩu phần (tên combo ghi "(N người)")
  const who = /\b(\d|hai|ba|bon|nam)\s+nguoi\b/.exec(t);
  const people = who ? num(who[1]!) : 0;
  const serves = (c: CatalogCombo) => Number(/\((\d+) người\)\s*$/u.exec(c.name)?.[1] ?? 0);
  return COMBOS.map((combo) => {
    const parts = combo.items.map((x) => BY_ID.get(x.product_id)).filter((x): x is CatalogItem => !!x);
    const total = combo.items.reduce((s, x) => s + x.price, 0);
    return {
      combo,
      total,
      parts,
      ok: parts.length === combo.items.length,
      kw: combo.keywords.some((k) => t.includes(k)) ? 1 : 0,
      enough: combo.items.length >= minItems ? 1 : 0,
      fits: serves(combo) >= people ? 1 : 0,
    };
  })
    .filter((c) => c.ok && c.total <= budget)
    .sort((a, b) => b.enough - a.enough || b.fits - a.fits || b.kw - a.kw || b.total - a.total || a.combo.id.localeCompare(b.combo.id))
    .map(({ combo, total, parts }) => ({ combo, total, parts }));
}
