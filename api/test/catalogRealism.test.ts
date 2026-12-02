import { describe, expect, it } from 'vitest';
import { normalizeVN } from '../src/lib/text';
import { COMBOS, ITEMS, isSpicy, itemById, searchCatalog, searchCombos } from '../src/services/catalogSearch';
import { comboFamily, planMeals } from '../src/services/mealPlan';
import { recommend } from '../src/services/recommendation';

// QC 02/12: combo đi chợ phải là nguyên liệu của một món nấu được, đồ uống / tráng miệng không có biến thể cay hay thêm
// trứng, và người không ăn cay không được gợi ý món "ít cay".

/** Công thức của từng combo sinh ra (tên không kèm số người) → nguyên liệu gốc, mỗi gốc đúng một mục. */
const RECIPES: Record<string, string[]> = {
  'Combo canh rau đậu hũ': ['rau_cai', 'dau_hu', 'hanh_toi'],
  'Combo trứng cà chua': ['trung', 'ca_chua', 'hanh_toi'],
  'Combo thịt kho trứng': ['ba_chi', 'trung', 'hanh_toi'],
  'Combo rau củ xào': ['rau_cai', 'khoai_tay', 'ca_chua'],
  'Combo đậu sốt cà chua': ['dau_hu', 'ca_chua', 'rau_cai'],
  'Combo ăn sáng nhanh': ['trung', 'sua_tuoi'],
  'Combo mì trứng rau cải': ['mi_goi', 'trung', 'rau_cai'],
  'Combo khoai tây xào thịt': ['ba_chi', 'khoai_tay', 'hanh_toi'],
};
const GENERATED = COMBOS.filter((c) => c.id.startsWith('cat_combo_'));
const basesOf = (c: (typeof COMBOS)[number]) => c.items.map((x) => itemById(x.product_id)!.base);
const SWEET = new Set(['tra_sua', 'ca_phe_sua', 'sinh_to', 'che']);

describe('combo đi chợ theo công thức', () => {
  it('khoảng 64 combo sinh ra, id dạng cat_combo_NNNN, mọi mục đều có trong catalog', () => {
    expect(GENERATED.length).toBe(64);
    for (const c of GENERATED) {
      expect(c.id).toMatch(/^cat_combo_\d{4}$/);
      for (const x of c.items) expect(itemById(x.product_id)?.type).toBe('grocery');
    }
  });

  it('không combo nào có hai mục cùng nguyên liệu gốc', () => {
    for (const c of COMBOS) {
      const bases = basesOf(c);
      expect(new Set(bases).size, c.name).toBe(bases.length);
    }
  });

  it('tên combo ghi số người ăn, nguyên liệu đúng và đủ theo công thức của tên', () => {
    for (const c of GENERATED) {
      const m = /^(.+) \((\d) người\)$/u.exec(c.name);
      expect(m, c.name).not.toBeNull();
      const recipe = RECIPES[m![1]!];
      expect(recipe, c.name).toBeDefined();
      expect([...basesOf(c)].sort()).toEqual([...recipe!].sort());
      // mô tả nói khẩu phần, không chỉ liệt kê nguyên liệu
      expect(c.description).toContain(`${m![2]} người`);
      expect(c.name).not.toMatch(/món\)/u);
    }
    // mỗi công thức đều có, nhiều mức giá khác nhau
    for (const name of Object.keys(RECIPES)) {
      const totals = GENERATED.filter((c) => c.name.startsWith(`${name} (`)).map((c) => c.items.reduce((s, x) => s + x.price, 0));
      expect(totals.length, name).toBeGreaterThanOrEqual(6);
      expect(new Set(totals).size, name).toBeGreaterThan(2);
    }
  });

  it('cùng món khác số người vẫn là một nhóm combo', () => {
    expect(comboFamily('Combo trứng cà chua (2 người)')).toBe(comboFamily('Combo trứng cà chua (3 người)'));
    expect(comboFamily('Combo trứng cà chua (2 người)')).toBe('combo trung ca chua');
  });

  it('"bữa cơm 3 món" ưu tiên combo nhiều nguyên liệu, "cho 3 người" ưu tiên combo đủ 3 người', () => {
    expect(searchCombos(200_000, 'đi chợ nấu bữa cơm 3 món')[0]!.combo.items.length).toBeGreaterThanOrEqual(3);
    expect(searchCombos(200_000, 'đi chợ nấu cơm cho 3 người')[0]!.combo.name).toMatch(/\(3 người\)$/u);
  });
});

describe('đồ uống và tráng miệng', () => {
  it('không có biến thể cay hay thêm trứng, thuộc tính spicy là false', () => {
    const sweet = ITEMS.filter((i) => SWEET.has(i.base));
    expect(sweet.length).toBeGreaterThan(400);
    for (const i of sweet) {
      const n = normalizeVN(i.name);
      expect(n, i.name).not.toMatch(/\bcay\b/);
      expect(n, i.name).not.toMatch(/\btrung\b/);
      expect(i.keywords.join(' . '), i.name).not.toMatch(/(?<!trai )\bcay\b|\btrung\b/);
      if (i.attributes.spicy !== undefined) expect(i.attributes.spicy).toBe(false);
    }
    expect(sweet.some((i) => i.name.endsWith('ít đường'))).toBe(true);
    expect(sweet.some((i) => i.name.endsWith('thêm topping'))).toBe(true);
  });

  it('món mặn vẫn giữ biến thể cay', () => {
    expect(ITEMS.some((i) => i.base === 'pho_bo' && i.name.endsWith('ít cay'))).toBe(true);
  });
});

describe('không ăn cay', () => {
  it('"ít cay", "cay vừa" và món có chữ cay đều tính là cay; trái cây thì không', () => {
    const byName = (re: RegExp) => ITEMS.find((i) => re.test(i.name))!;
    expect(isSpicy(byName(/ít cay$/u))).toBe(true);
    expect(isSpicy(byName(/cay vừa$/u))).toBe(true);
    expect(isSpicy(byName(/^Sinh tố xoài$/u))).toBe(false);
    expect(isSpicy(byName(/^Giỏ trái cây mùa$/u))).toBe(false);
  });

  it('tìm kiếm và gợi ý bỏ món cay, kể cả "ít cay"', () => {
    const res = searchCatalog({ q: 'phở không ăn cay', types: ['food'], pageSize: 50 });
    expect(res.total).toBeGreaterThan(0);
    expect(res.hits.every((h) => !isSpicy(h.item))).toBe(true);
    expect(res.hits.some((h) => /cay/u.test(h.item.name))).toBe(false);
    // "cay" là điều kiện loại, không phải từ cần tìm
    expect(res.query.terms).not.toContain('cay');
    for (const text of ['mình không ăn cay, gợi ý món ăn trưa', 'ko cay nha, ăn gì 60k']) {
      const r = recommend({ intentType: 'food', budget: 60_000, text });
      expect(r.cards.length).toBeGreaterThan(0);
      for (const c of r.cards) expect(isSpicy(itemById(c.id)!), c.name).toBe(false);
    }
  });

  it('kế hoạch ăn uống bỏ món cay, kể cả "ít cay"', () => {
    for (const budget of [90_000, 150_000, 300_000]) {
      for (const q of [{ budget, text: 'không ăn cay' }, { budget, notSpicy: true }]) {
        const r = planMeals(q);
        expect(r.plan).not.toBeNull();
        for (const m of r.plan!.meals) {
          expect(isSpicy(m.item), m.item.name).toBe(false);
          expect(normalizeVN(m.item.name)).not.toMatch(/\bcay\b/);
        }
      }
    }
  });
});
