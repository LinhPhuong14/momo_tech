/**
 * Sinh catalog mẫu (~5.000 mục) theo dạng phản hồi API danh sách: `npm run gen:catalog -w api`.
 * Tất định (PRNG có seed) để test và bản build luôn cùng dữ liệu.
 *
 * DỮ LIỆU MẪU: tên người bán là "Quán mẫu"/"Shop mẫu" kèm số, không có quán, thương hiệu, địa chỉ hay khuyến mãi thật;
 * giá là khoảng giá phổ biến ước lượng để demo. Mọi mục có `sample: true`, `verified: false`; web ghi "Ví dụ minh hoạ".
 * 24 mục đầu giữ nguyên id và giá của recommendations.json cũ để hành vi gợi ý và test không đổi.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import seed from '../src/data/recommendations.json' with { type: 'json' };

type Kind = 'food' | 'grocery' | 'product';
interface Base {
  key: string;
  kind: Kind;
  name: string;
  category: string;
  price: [number, number];
  unit: string;
  keywords: string[];
  platforms: PlatformKey[];
}
type PlatformKey = 'grabfood' | 'shopeefood' | 'shopee' | 'tiktokshop' | 'lazada';

const PLATFORMS: Record<PlatformKey, { name: string; deeplink: string }> = {
  grabfood: { name: 'Grab Food', deeplink: 'https://food.grab.com/vn/vi/' },
  shopeefood: { name: 'ShopeeFood', deeplink: 'https://shopeefood.vn/' },
  shopee: { name: 'Shopee', deeplink: 'https://shopee.vn/' },
  tiktokshop: { name: 'TikTok Shop', deeplink: 'https://www.tiktok.com/shop' },
  lazada: { name: 'Lazada', deeplink: 'https://www.lazada.vn/' },
};
const FOOD_P: PlatformKey[] = ['grabfood', 'shopeefood'];
const SHOP_P: PlatformKey[] = ['shopee', 'tiktokshop', 'lazada'];

const CATEGORY_LABEL: Record<string, string> = {
  com: 'Cơm',
  bun_pho: 'Bún, phở, mì',
  an_vat: 'Ăn vặt, bánh',
  do_uong: 'Đồ uống',
  lau_nuong: 'Lẩu, nướng',
  quoc_te: 'Món quốc tế',
  rau_cu: 'Rau củ, trái cây',
  thit_ca: 'Thịt, cá, trứng',
  kho: 'Đồ khô, gạo, sữa',
  thoi_trang: 'Thời trang',
  cong_nghe: 'Công nghệ, phụ kiện',
  lam_dep: 'Làm đẹp',
  gia_dung: 'Gia dụng',
  van_phong: 'Văn phòng phẩm',
};

/** 48 món/sản phẩm gốc; mỗi gốc có một ảnh minh hoạ /assets/rec/<key>.webp. */
const BASES: Base[] = [
  { key: 'com_tam', kind: 'food', name: 'Cơm tấm sườn bì chả', category: 'com', price: [35000, 65000], unit: 'phần', keywords: ['com', 'com tam', 'suon', 'mien nam'], platforms: FOOD_P },
  { key: 'pho_bo', kind: 'food', name: 'Phở bò', category: 'bun_pho', price: [45000, 85000], unit: 'tô', keywords: ['pho', 'pho bo', 'bua sang', 'nuoc'], platforms: FOOD_P },
  { key: 'bun_bo_hue', kind: 'food', name: 'Bún bò Huế', category: 'bun_pho', price: [40000, 70000], unit: 'tô', keywords: ['bun', 'bun bo', 'hue', 'cay', 'nuoc'], platforms: FOOD_P },
  { key: 'banh_mi', kind: 'food', name: 'Bánh mì thịt nướng', category: 'an_vat', price: [20000, 40000], unit: 'ổ', keywords: ['banh mi', 'bua sang', 'nhanh', 're'], platforms: FOOD_P },
  { key: 'com_ga', kind: 'food', name: 'Cơm gà xối mỡ', category: 'com', price: [40000, 75000], unit: 'phần', keywords: ['com', 'ga', 'com ga'], platforms: FOOD_P },
  { key: 'bun_cha', kind: 'food', name: 'Bún chả Hà Nội', category: 'bun_pho', price: [40000, 80000], unit: 'phần', keywords: ['bun', 'bun cha', 'mien bac', 'nuong'], platforms: FOOD_P },
  { key: 'lau_thai', kind: 'food', name: 'Lẩu Thái hải sản', category: 'lau_nuong', price: [160000, 320000], unit: 'nồi', keywords: ['lau', 'lau thai', 'hai san', 'nhom', 'toi'], platforms: FOOD_P },
  { key: 'sushi', kind: 'food', name: 'Sushi set', category: 'quoc_te', price: [99000, 220000], unit: 'set', keywords: ['sushi', 'nhat', 'ca song'], platforms: FOOD_P },
  { key: 'ga_ran', kind: 'food', name: 'Gà rán', category: 'quoc_te', price: [59000, 139000], unit: 'combo', keywords: ['ga ran', 'ga', 'fast food', 'khoai tay chien'], platforms: FOOD_P },
  { key: 'tra_sua', kind: 'food', name: 'Trà sữa trân châu đường đen', category: 'do_uong', price: [30000, 65000], unit: 'ly', keywords: ['tra sua', 'do uong', 'tran chau', 'an vat'], platforms: FOOD_P },
  { key: 'bit_tet', kind: 'food', name: 'Bò bít tết khoai tây', category: 'quoc_te', price: [120000, 260000], unit: 'phần', keywords: ['bit tet', 'bo', 'au', 'steak'], platforms: FOOD_P },
  { key: 'mi_quang', kind: 'food', name: 'Mì Quảng gà', category: 'bun_pho', price: [35000, 60000], unit: 'tô', keywords: ['mi', 'mi quang', 'mien trung', 'ga'], platforms: FOOD_P },
  { key: 'hu_tieu', kind: 'food', name: 'Hủ tiếu Nam Vang', category: 'bun_pho', price: [40000, 70000], unit: 'tô', keywords: ['hu tieu', 'nuoc', 'mien nam', 'bua sang'], platforms: FOOD_P },
  { key: 'banh_xeo', kind: 'food', name: 'Bánh xèo miền Tây', category: 'an_vat', price: [35000, 70000], unit: 'phần', keywords: ['banh xeo', 'mien tay', 'chien gion'], platforms: FOOD_P },
  { key: 'goi_cuon', kind: 'food', name: 'Gỏi cuốn tôm thịt', category: 'an_vat', price: [25000, 50000], unit: 'phần', keywords: ['goi cuon', 'an vat', 'healthy', 'tom'], platforms: FOOD_P },
  { key: 'com_rang', kind: 'food', name: 'Cơm rang dương châu', category: 'com', price: [35000, 65000], unit: 'đĩa', keywords: ['com', 'com rang', 'com chien', 'nhanh'], platforms: FOOD_P },
  { key: 'mi_xao', kind: 'food', name: 'Mì xào bò', category: 'bun_pho', price: [40000, 75000], unit: 'đĩa', keywords: ['mi', 'mi xao', 'bo'], platforms: FOOD_P },
  { key: 'pizza', kind: 'food', name: 'Pizza phô mai', category: 'quoc_te', price: [89000, 259000], unit: 'bánh', keywords: ['pizza', 'y', 'pho mai', 'nhom'], platforms: FOOD_P },
  { key: 'burger', kind: 'food', name: 'Burger bò phô mai', category: 'quoc_te', price: [49000, 119000], unit: 'cái', keywords: ['burger', 'hamburger', 'fast food', 'bo'], platforms: FOOD_P },
  { key: 'ca_phe_sua', kind: 'food', name: 'Cà phê sữa đá', category: 'do_uong', price: [18000, 45000], unit: 'ly', keywords: ['ca phe', 'cafe', 'do uong', 'bua sang'], platforms: FOOD_P },
  { key: 'sinh_to', kind: 'food', name: 'Sinh tố xoài', category: 'do_uong', price: [25000, 55000], unit: 'ly', keywords: ['sinh to', 'xoai', 'do uong', 'trai cay'], platforms: FOOD_P },
  { key: 'che', kind: 'food', name: 'Chè thập cẩm', category: 'an_vat', price: [18000, 40000], unit: 'ly', keywords: ['che', 'trang mieng', 'ngot', 'an vat'], platforms: FOOD_P },
  { key: 'banh_cuon', kind: 'food', name: 'Bánh cuốn nóng', category: 'an_vat', price: [25000, 50000], unit: 'đĩa', keywords: ['banh cuon', 'bua sang', 'mien bac'], platforms: FOOD_P },
  { key: 'chao_ga', kind: 'food', name: 'Cháo gà', category: 'bun_pho', price: [25000, 50000], unit: 'tô', keywords: ['chao', 'chao ga', 'om', 'bua sang', 'nhe'], platforms: FOOD_P },
  { key: 'rau_cai', kind: 'grocery', name: 'Rau cải xanh', category: 'rau_cu', price: [12000, 25000], unit: '500g', keywords: ['rau', 'rau cai', 'rau xanh'], platforms: ['shopee', 'lazada'] },
  { key: 'dau_hu', kind: 'grocery', name: 'Đậu hũ non', category: 'thit_ca', price: [15000, 28000], unit: '300g', keywords: ['dau hu', 'dau phu', 'chay'], platforms: ['shopee', 'lazada'] },
  { key: 'ba_chi', kind: 'grocery', name: 'Thịt ba chỉ', category: 'thit_ca', price: [40000, 75000], unit: '300g', keywords: ['thit', 'ba chi', 'heo'], platforms: ['shopee', 'lazada'] },
  { key: 'trung', kind: 'grocery', name: 'Trứng gà', category: 'thit_ca', price: [28000, 45000], unit: '10 quả', keywords: ['trung', 'trung ga'], platforms: ['shopee', 'lazada'] },
  { key: 'ca_chua', kind: 'grocery', name: 'Cà chua', category: 'rau_cu', price: [12000, 25000], unit: '500g', keywords: ['ca chua', 'cu qua', 'rau cu'], platforms: ['shopee', 'lazada'] },
  { key: 'gao', kind: 'grocery', name: 'Gạo thơm', category: 'kho', price: [85000, 180000], unit: '5kg', keywords: ['gao', 'gao thom', 'com'], platforms: ['shopee', 'lazada', 'tiktokshop'] },
  { key: 'sua_tuoi', kind: 'grocery', name: 'Sữa tươi', category: 'kho', price: [30000, 60000], unit: '1 lít', keywords: ['sua', 'sua tuoi', 'bua sang'], platforms: ['shopee', 'lazada', 'tiktokshop'] },
  { key: 'ca_hoi', kind: 'grocery', name: 'Cá hồi phi lê', category: 'thit_ca', price: [120000, 260000], unit: '300g', keywords: ['ca', 'ca hoi', 'hai san'], platforms: ['shopee', 'lazada'] },
  { key: 'khoai_tay', kind: 'grocery', name: 'Khoai tây', category: 'rau_cu', price: [15000, 35000], unit: '1kg', keywords: ['khoai tay', 'cu', 'rau cu'], platforms: ['shopee', 'lazada'] },
  { key: 'hanh_toi', kind: 'grocery', name: 'Hành tím và tỏi', category: 'rau_cu', price: [15000, 35000], unit: '300g', keywords: ['hanh', 'toi', 'gia vi'], platforms: ['shopee', 'lazada'] },
  { key: 'mi_goi', kind: 'grocery', name: 'Mì gói', category: 'kho', price: [25000, 120000], unit: 'thùng nhỏ', keywords: ['mi goi', 'mi tom', 'an lien'], platforms: ['shopee', 'lazada', 'tiktokshop'] },
  { key: 'trai_cay', kind: 'grocery', name: 'Giỏ trái cây mùa', category: 'rau_cu', price: [60000, 250000], unit: 'giỏ', keywords: ['trai cay', 'hoa qua', 'xoai', 'thanh long'], platforms: ['shopee', 'lazada'] },
  { key: 'ao_thun', kind: 'product', name: 'Áo thun cotton basic', category: 'thoi_trang', price: [79000, 199000], unit: 'cái', keywords: ['ao', 'ao thun', 'quan ao', 'thoi trang'], platforms: SHOP_P },
  { key: 'tai_nghe', kind: 'product', name: 'Tai nghe Bluetooth', category: 'cong_nghe', price: [129000, 690000], unit: 'cái', keywords: ['tai nghe', 'bluetooth', 'cong nghe', 'phu kien', 'nghe nhac'], platforms: SHOP_P },
  { key: 'so_tay', kind: 'product', name: 'Sổ tay kèm bút gel', category: 'van_phong', price: [29000, 89000], unit: 'bộ', keywords: ['so tay', 'but', 'van phong pham', 'hoc tap'], platforms: SHOP_P },
  { key: 'kem_chong_nang', kind: 'product', name: 'Kem chống nắng', category: 'lam_dep', price: [99000, 390000], unit: 'tuýp', keywords: ['kem chong nang', 'my pham', 'cham soc da', 'spf'], platforms: SHOP_P },
  { key: 'binh_giu_nhiet', kind: 'product', name: 'Bình giữ nhiệt inox', category: 'gia_dung', price: [89000, 259000], unit: 'cái', keywords: ['binh giu nhiet', 'binh nuoc', 'gia dung'], platforms: SHOP_P },
  { key: 'balo', kind: 'product', name: 'Balo tối giản', category: 'thoi_trang', price: [149000, 590000], unit: 'cái', keywords: ['balo', 'tui', 'di hoc', 'di lam', 'thoi trang'], platforms: SHOP_P },
  { key: 'giay', kind: 'product', name: 'Giày sneaker vải trắng', category: 'thoi_trang', price: [199000, 690000], unit: 'đôi', keywords: ['giay', 'sneaker', 'thoi trang'], platforms: SHOP_P },
  { key: 'sac_du_phong', kind: 'product', name: 'Sạc dự phòng', category: 'cong_nghe', price: [149000, 590000], unit: 'cái', keywords: ['sac du phong', 'pin', 'cong nghe', 'phu kien'], platforms: SHOP_P },
  { key: 'op_lung', kind: 'product', name: 'Ốp lưng điện thoại', category: 'cong_nghe', price: [25000, 129000], unit: 'cái', keywords: ['op lung', 'dien thoai', 'phu kien'], platforms: SHOP_P },
  { key: 'son_moi', kind: 'product', name: 'Son môi lì', category: 'lam_dep', price: [79000, 350000], unit: 'thỏi', keywords: ['son', 'son moi', 'my pham', 'trang diem'], platforms: SHOP_P },
  { key: 'noi_chien', kind: 'product', name: 'Nồi chiên không dầu', category: 'gia_dung', price: [690000, 2490000], unit: 'cái', keywords: ['noi chien', 'noi chien khong dau', 'gia dung', 'nha bep'], platforms: SHOP_P },
  { key: 'den_ban', kind: 'product', name: 'Đèn bàn LED', category: 'gia_dung', price: [99000, 399000], unit: 'cái', keywords: ['den ban', 'den', 'hoc tap', 'gia dung'], platforms: SHOP_P },
];

/** Biến thể theo nhóm: hậu tố tên, hệ số giá, từ khoá thêm. */
const FOOD_VARIANTS = [
  { s: '', m: 1, k: [] as string[] },
  { s: '(size lớn)', m: 1.3, k: ['size lon', 'no'] },
  { s: '(phần nhỏ)', m: 0.8, k: ['phan nho', 're'] },
  { s: 'đặc biệt', m: 1.45, k: ['dac biet', 'day du'] },
  { s: 'thêm trứng', m: 1.12, k: ['trung'] },
  { s: 'combo 2 người', m: 1.9, k: ['2 nguoi', 'combo', 'nhom'] },
  { s: 'ít cay', m: 1, k: ['it cay'] },
  { s: 'cay vừa', m: 1, k: ['cay'] },
  { s: 'kèm nước', m: 1.25, k: ['kem nuoc', 'do uong'] },
  { s: 'giao nhanh', m: 1.05, k: ['nhanh', 'giao nhanh'] },
];
/**
 * Đồ uống và tráng miệng không có vị cay hay món thêm trứng: cùng vị trí, cùng hệ số giá với FOOD_VARIANTS (giá, người
 * bán, đánh giá của từng mục giữ nguyên), chỉ đổi hậu tố và từ khoá.
 */
const SWEET_BASES = new Set(['tra_sua', 'ca_phe_sua', 'sinh_to', 'che']);
const SWEET_VARIANTS = FOOD_VARIANTS.map((v) =>
  v.s === 'thêm trứng'
    ? { s: 'thêm topping', m: v.m, k: ['topping'] }
    : v.s === 'ít cay'
      ? { s: 'ít đường', m: v.m, k: ['it duong'] }
      : v.s === 'cay vừa'
        ? { s: 'ít đá', m: v.m, k: ['it da'] }
        : v.s === 'kèm nước'
          ? { s: 'kèm bánh ngọt', m: v.m, k: ['kem banh', 'an vat'] }
          : v,
);
const GROCERY_VARIANTS = [
  { s: '', m: 1, k: [] as string[] },
  { s: 'hữu cơ', m: 1.6, k: ['huu co', 'sach'] },
  { s: 'loại 1', m: 1.25, k: ['loai 1'] },
  { s: 'gói tiết kiệm', m: 0.85, k: ['tiet kiem', 're'] },
  { s: 'giao trong 2 giờ', m: 1.08, k: ['giao nhanh'] },
];
const PRODUCT_VARIANTS = [
  { s: '', m: 1, k: [] as string[] },
  { s: 'màu hồng', m: 1, k: ['mau hong'] },
  { s: 'màu đen', m: 1, k: ['mau den'] },
  { s: 'màu trắng', m: 1, k: ['mau trang'] },
  { s: 'bản nâng cấp', m: 1.45, k: ['nang cap', 'cao cap'] },
  { s: 'bản phổ thông', m: 0.8, k: ['pho thong', 're'] },
  { s: 'kèm quà tặng', m: 1.15, k: ['qua tang'] },
  { s: 'chính hãng mẫu', m: 1.2, k: ['bao hanh'] },
];
const TAGS = ['Phù hợp ngân sách', 'Bán chạy', 'Mới', 'Giao nhanh', 'Được đánh giá cao', null, null, null];

// PRNG tất định (mulberry32)
let s = 0x5f3759df;
const rnd = () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
const round1k = (n: number) => Math.max(1000, Math.round(n / 1000) * 1000);
const k = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0).replace('.', ',')}tr` : `${Math.round(n / 1000)}k`);

const PER_BASE: Record<Kind, number> = { food: 130, grocery: 60, product: 90 };

interface Item {
  id: string;
  object: 'catalog_item';
  type: Kind;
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
interface Combo {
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

const items: Item[] = [];
const combos: Combo[] = [];

// 1) 24 mục cũ giữ nguyên id, tên, giá, nền tảng, từ khoá
const SEED_BASE: Record<string, string> = {
  food_001: 'com_tam', food_002: 'pho_bo', food_003: 'bun_bo_hue', food_004: 'banh_mi', food_005: 'com_ga', food_006: 'bun_cha',
  food_007: 'lau_thai', food_008: 'sushi', food_009: 'ga_ran', food_010: 'tra_sua', food_011: 'bit_tet', food_012: 'mi_quang',
  prod_001: 'rau_cai', prod_002: 'dau_hu', prod_003: 'ba_chi', prod_004: 'trung', prod_005: 'ca_chua', prod_006: 'ao_thun',
  prod_007: 'tai_nghe', prod_008: 'so_tay', prod_009: 'kem_chong_nang', prod_010: 'binh_giu_nhiet',
};
type SeedItem = { id: string; type: string; name: string; price_min?: number; price_max?: number; price_display?: string; platform: string; platform_key: string; deeplink?: string; keywords: string[]; rating?: number | null; tag: string | null; items?: { product_id: string; price: number }[] };
for (const it of (seed as { items: SeedItem[] }).items) {
  if (it.type === 'combo') {
    combos.push({
      id: it.id,
      object: 'catalog_combo',
      type: 'combo',
      name: it.name,
      description: 'Combo đi chợ nấu tại nhà, giá theo từng món.',
      media: { thumbnail_url: '/assets/rec/combo.webp', alt: it.name },
      platform: { key: it.platform_key as PlatformKey, name: it.platform },
      items: it.items!,
      keywords: it.keywords,
      tags: it.tag ? [it.tag] : [],
      sample: true,
      verified: false,
    });
    continue;
  }
  const base = BASES.find((b) => b.key === SEED_BASE[it.id])!;
  items.push({
    id: it.id,
    object: 'catalog_item',
    type: it.type as Kind,
    base: base.key,
    name: it.name,
    description: `${base.name}, ${base.unit}. Giá tham khảo để demo.`,
    category: { key: base.category, label: CATEGORY_LABEL[base.category]! },
    seller: { id: `seller_${it.id}`, name: base.kind === 'food' ? 'Quán mẫu 0000' : 'Shop mẫu 0000' },
    price: { min: it.price_min!, max: it.price_max!, currency: 'VND', display: it.price_display! },
    unit: base.unit,
    platform: { key: it.platform_key as PlatformKey, name: it.platform },
    deeplink: it.deeplink!,
    media: { thumbnail_url: `/assets/rec/${base.key}.webp`, alt: it.name },
    rating: { average: it.rating ?? null, count: 120 },
    tags: it.tag ? [it.tag] : [],
    keywords: it.keywords,
    attributes: {},
    availability: { in_stock: true, delivery_minutes: base.kind === 'food' ? 25 : null },
    sample: true,
    verified: false,
  });
}

// 2) Sinh thêm theo từng gốc × biến thể × người bán
let n = 0;
for (const base of BASES) {
  const variants = base.kind === 'food' ? (SWEET_BASES.has(base.key) ? SWEET_VARIANTS : FOOD_VARIANTS) : base.kind === 'grocery' ? GROCERY_VARIANTS : PRODUCT_VARIANTS;
  const target = PER_BASE[base.kind];
  for (let i = 0; i < target; i++) {
    n++;
    const v = variants[i % variants.length]!;
    const sellerNo = String(1 + Math.floor(rnd() * 9000)).padStart(4, '0');
    const spread = 0.82 + rnd() * 0.4;
    const lo = round1k(base.price[0] * v.m * spread);
    const hi = Math.max(lo + 1000, round1k(base.price[1] * v.m * spread));
    const pk = pick(base.platforms);
    const rating = rnd() < 0.08 ? null : Math.round((3.6 + rnd() * 1.4) * 10) / 10;
    const tag = pick(TAGS);
    const name = v.s ? `${base.name} ${v.s}` : base.name;
    const attrs: Record<string, string | number | boolean> =
      base.kind === 'food'
        ? { spicy: v.k.includes('cay'), portion: v.k.includes('2 nguoi') ? 2 : 1, vegetarian: false }
        : base.kind === 'grocery'
          ? { organic: v.k.includes('huu co'), pack: base.unit }
          : { warranty_months: v.k.includes('bao hanh') ? 12 : 0, color: (v.s.startsWith('màu') ? v.s.slice(4) : 'nhiều màu') };
    items.push({
      id: `cat_${base.kind}_${String(n).padStart(5, '0')}`,
      object: 'catalog_item',
      type: base.kind,
      base: base.key,
      name,
      description: `${name}, ${base.unit}${rating ? `, đánh giá ${String(rating).replace('.', ',')}/5` : ''}. Dữ liệu mẫu để demo.`,
      category: { key: base.category, label: CATEGORY_LABEL[base.category]! },
      seller: { id: `seller_${base.kind}_${sellerNo}`, name: `${base.kind === 'food' ? 'Quán mẫu' : 'Shop mẫu'} ${sellerNo}` },
      price: { min: lo, max: hi, currency: 'VND', display: `${k(lo)}–${k(hi)}/${base.unit}` },
      unit: base.unit,
      platform: { key: pk, name: PLATFORMS[pk].name },
      deeplink: PLATFORMS[pk].deeplink,
      media: { thumbnail_url: `/assets/rec/${base.key}.webp`, alt: name },
      rating: { average: rating, count: rating ? 5 + Math.floor(rnd() * 4000) : 0 },
      tags: tag ? [tag] : [],
      keywords: [...new Set([...base.keywords, ...v.k])],
      attributes: attrs,
      availability: { in_stock: rnd() > 0.06, delivery_minutes: base.kind === 'food' ? 15 + Math.floor(rnd() * 35) : null },
      sample: true,
      verified: false,
    });
  }
}

// 3) Combo đi chợ theo công thức: mỗi combo là nguyên liệu của một món nấu được, mỗi nguyên liệu gốc đúng một mục
//    (không bao giờ hai mục cùng gốc). Tên ghi số người ăn "(N người)", không phải số nguyên liệu; mô tả ghi khẩu phần
//    và phần mua dư (trứng cả vỉ, hành tỏi 300g) để dùng bữa sau. Gạo (5kg) và cá hồi (đắt) không vào combo.
interface Recipe {
  name: string;
  bases: string[];
  serves: number;
  note: string;
  keywords: string[];
}
const RECIPES: Recipe[] = [
  { name: 'Combo canh rau đậu hũ', bases: ['rau_cai', 'dau_hu', 'hanh_toi'], serves: 2, note: 'Nấu 1 bữa canh cho 2 người; hành tỏi 300g còn dư dùng bữa sau.', keywords: ['rau', 'dau hu', 'canh', 'bua toi', 'nau an'] },
  { name: 'Combo trứng cà chua', bases: ['trung', 'ca_chua', 'hanh_toi'], serves: 2, note: 'Nấu 1 bữa cho 2 người; trứng mua cả vỉ 10 quả, dư dùng bữa sau.', keywords: ['trung', 'ca chua', 'bua sang', 'nau an'] },
  { name: 'Combo thịt kho trứng', bases: ['ba_chi', 'trung', 'hanh_toi'], serves: 3, note: 'Kho 1 nồi đủ 1 bữa cho 3 người; trứng mua cả vỉ 10 quả, dư dùng bữa sau.', keywords: ['thit', 'trung', 'kho', 'bua toi', 'nau an'] },
  { name: 'Combo rau củ xào', bases: ['rau_cai', 'khoai_tay', 'ca_chua'], serves: 3, note: 'Xào 1 bữa cho 3 người; khoai tây 1kg còn dư dùng bữa sau.', keywords: ['rau cu', 'xao', 'healthy', 'nau an'] },
  { name: 'Combo đậu sốt cà chua', bases: ['dau_hu', 'ca_chua', 'rau_cai'], serves: 2, note: 'Bữa tối tiết kiệm cho 2 người: đậu sốt cà chua và rau cải luộc.', keywords: ['dau hu', 'ca chua', 'bua toi', 'tiet kiem', 'nau an'] },
  { name: 'Combo ăn sáng nhanh', bases: ['trung', 'sua_tuoi'], serves: 2, note: 'Bữa sáng cho 2 người: trứng ốp và sữa tươi; trứng cả vỉ và sữa 1 lít dùng được vài bữa.', keywords: ['bua sang', 'nhanh', 'nau an'] },
  { name: 'Combo mì trứng rau cải', bases: ['mi_goi', 'trung', 'rau_cai'], serves: 2, note: 'Bữa sáng nhanh cho 2 người; mì gói cả thùng nhỏ và trứng cả vỉ, dư dùng nhiều bữa.', keywords: ['mi goi', 'trung', 'bua sang', 'nhanh', 'nau an'] },
  { name: 'Combo khoai tây xào thịt', bases: ['ba_chi', 'khoai_tay', 'hanh_toi'], serves: 3, note: 'Xào 1 bữa cho 3 người; khoai tây 1kg và hành tỏi còn dư dùng bữa sau.', keywords: ['thit', 'khoai tay', 'xao', 'bua toi', 'nau an'] },
];
// Món tạp hoá rẻ, còn hàng; mì gói bán theo thùng nên khoảng giá trên cao hơn (combo lấy giá thấp của từng mục)
const groceries = items.filter((i) => i.type === 'grocery' && i.price.max <= (i.base === 'mi_goi' ? 130000 : 90000) && i.availability.in_stock);
for (let i = 0; i < 64; i++) {
  const r = RECIPES[i % RECIPES.length]!;
  // Mỗi combo chọn sàn và người bán/biến thể riêng nên cùng một món có nhiều mức giá
  const pk: PlatformKey = rnd() < 0.5 ? 'shopee' : 'lazada';
  const parts = r.bases.map((b) => {
    const pool = groceries.filter((g) => g.base === b && g.platform.key === pk);
    if (pool.length === 0) throw new Error(`combo: không có ${b} trên ${pk}`);
    return pick(pool);
  });
  const name = `${r.name} (${r.serves} người)`;
  combos.push({
    id: `cat_combo_${String(i + 1).padStart(4, '0')}`,
    object: 'catalog_combo',
    type: 'combo',
    name,
    description: `${r.note} Gồm: ${parts.map((p) => (p.name.includes(p.unit) ? p.name : `${p.name} (${p.unit})`)).join(', ')}.`,
    media: { thumbnail_url: '/assets/rec/combo.webp', alt: name },
    platform: { key: pk, name: PLATFORMS[pk].name },
    items: parts.map((p) => ({ product_id: p.id, price: p.price.min })),
    keywords: [...r.keywords],
    tags: [],
    sample: true,
    verified: false,
  });
}

const out = {
  _note:
    'DỮ LIỆU MẪU sinh bằng api/scripts/gen-catalog.ts (tất định). Người bán là "Quán mẫu"/"Shop mẫu" kèm số, không phải quán hay thương hiệu thật; giá là khoảng tham khảo để demo; deeplink trỏ về trang chủ nền tảng. Web phải ghi "Ví dụ minh hoạ". Thay bằng nguồn thật thì giữ nguyên schema.',
  object: 'list',
  api_version: '2026-11-30',
  total: items.length + combos.length,
  counts: { items: items.length, combos: combos.length },
  platforms: PLATFORMS,
  categories: CATEGORY_LABEL,
  data: items,
  combos,
};
const target = join(dirname(fileURLToPath(import.meta.url)), '../src/data/catalog.json');
writeFileSync(target, JSON.stringify(out) + '\n');
console.log(`catalog: ${items.length} items + ${combos.length} combos -> ${target}`);
