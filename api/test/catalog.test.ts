import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { AGENT_TOOLS } from '../src/agent/tools';
import { ITEMS, COMBOS, searchCatalog, searchCombos } from '../src/services/catalogSearch';
import { recommend } from '../src/services/recommendation';

describe('catalog mẫu', () => {
  it('có từ 1.000 tới 10.000 mục, đều là dữ liệu mẫu, có ảnh và giá hợp lệ', () => {
    expect(ITEMS.length).toBeGreaterThanOrEqual(1000);
    expect(ITEMS.length).toBeLessThanOrEqual(10_000);
    for (const i of ITEMS) {
      expect(i.sample).toBe(true);
      expect(i.verified).toBe(false);
      expect(i.price.min).toBeLessThanOrEqual(i.price.max);
      expect(i.media.thumbnail_url).toMatch(/^\/assets\/rec\/[a-z_]+\.webp$/);
      expect(i.deeplink).toMatch(/^https:\/\//);
    }
    // không có tên quán thật: người bán đều là "Quán mẫu"/"Shop mẫu"
    expect(ITEMS.every((i) => /^(Quán|Shop) mẫu \d{4}$/.test(i.seller.name))).toBe(true);
    expect(COMBOS.length).toBeGreaterThan(10);
  });

  it('id không trùng', () => {
    const ids = [...ITEMS.map((i) => i.id), ...COMBOS.map((c) => c.id)];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('searchCatalog', () => {
  it('gõ không dấu vẫn tìm được, khớp tên đứng đầu', () => {
    const r = searchCatalog({ q: 'tai nghe', pageSize: 5 });
    expect(r.total).toBeGreaterThan(0);
    expect(r.hits.every((h) => h.item.base === 'tai_nghe')).toBe(true);
    expect(searchCatalog({ q: 'kem chong nang', pageSize: 1 }).hits[0]!.item.base).toBe('kem_chong_nang');
  });

  it('gõ có dấu: "phở" không bị "phô mai" chen lên', () => {
    const r = searchCatalog({ q: 'muốn ăn phở', diverse: true, pageSize: 3 });
    expect(r.hits[0]!.item.base).toBe('pho_bo');
    expect(r.hits.slice(0, 2).some((h) => h.item.base === 'pizza')).toBe(false);
  });

  it('gõ dở thì mở rộng theo tiền tố', () => {
    const r = searchCatalog({ q: 'sush', pageSize: 3 });
    expect(r.query.expanded.sush).toContain('sushi');
    expect(r.hits[0]!.item.base).toBe('sushi');
  });

  it('lọc giá, loại, sàn, đánh giá, còn hàng; facet tính trên toàn bộ kết quả', () => {
    const r = searchCatalog({ q: 'bun', types: ['food'], maxPrice: 60_000, platforms: ['grabfood'], minRating: 4, inStockOnly: true, pageSize: 50 });
    expect(r.total).toBeGreaterThan(0);
    for (const h of r.hits) {
      expect(h.item.type).toBe('food');
      expect(h.item.price.max).toBeLessThanOrEqual(60_000);
      expect(h.item.platform.key).toBe('grabfood');
      expect(h.item.rating.average!).toBeGreaterThanOrEqual(4);
      expect(h.item.availability.in_stock).toBe(true);
    }
    expect(r.facets.type.reduce((s, f) => s + f.count, 0)).toBe(r.total);
    expect(r.facets.price.reduce((s, f) => s + f.count, 0)).toBe(r.total);
  });

  it('sắp xếp theo giá và phân trang không trùng lặp', () => {
    const p1 = searchCatalog({ types: ['product'], sort: 'price_asc', pageSize: 20, page: 1 });
    const p2 = searchCatalog({ types: ['product'], sort: 'price_asc', pageSize: 20, page: 2 });
    const prices = [...p1.hits, ...p2.hits].map((h) => h.item.price.max);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(new Set([...p1.hits, ...p2.hits].map((h) => h.item.id)).size).toBe(40);
    expect(p1.has_more).toBe(true);
  });

  it('diverse: mỗi món gốc một kết quả', () => {
    const r = searchCatalog({ q: 'com', diverse: true, pageSize: 10 });
    const bases = r.hits.map((h) => h.item.base);
    expect(new Set(bases).size).toBe(bases.length);
  });

  it('tất định và nhanh trên ~5.000 mục', () => {
    const a = searchCatalog({ q: 'trà sữa', pageSize: 10 }).hits.map((h) => h.item.id);
    const b = searchCatalog({ q: 'trà sữa', pageSize: 10 }).hits.map((h) => h.item.id);
    expect(a).toEqual(b);
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) searchCatalog({ q: 'hôm nay ăn gì với 150k', maxPrice: 150_000, sort: 'budget_fit', diverse: true, pageSize: 5 });
    expect((performance.now() - t0) / 50).toBeLessThan(50);
  });

  it('combo đi chợ vừa ngân sách, đủ thành phần', () => {
    const [c] = searchCombos(100_000, 'rau cu');
    expect(c!.total).toBeLessThanOrEqual(100_000);
    expect(c!.parts).toHaveLength(c!.combo.items.length);
  });
});

describe('recommend trên catalog', () => {
  it('không gợi ý phần nhóm khi không nhắc tới nhóm; có khi nhắc', () => {
    const solo = recommend({ intentType: 'food', budget: 150_000, text: 'tối nay ăn gì' });
    expect(solo.cards.every((c) => !/2 người/.test(c.name))).toBe(true);
    const group = recommend({ intentType: 'food', budget: 300_000, text: 'lẩu cho nhóm 2 người' });
    expect(group.cards[0]!.name).toMatch(/Lẩu/);
  });
  it('mỗi thẻ là một món gốc khác nhau, có ảnh minh hoạ', () => {
    const r = recommend({ intentType: 'product', budget: 500_000 });
    expect(r.cards.length).toBeGreaterThanOrEqual(3);
    expect(r.cards.every((c) => c.thumbnail_url.endsWith('.webp'))).toBe(true);
  });
});

describe('GET /api/catalog/search và tool search_catalog', () => {
  it('trả danh sách kiểu API có phân trang và facet', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const login = await request(app).post('/api/auth/login').send({ email: 'demo1@test.com', password: 'demo123' }).expect(200);
    const r = await request(app)
      .get('/api/catalog/search')
      .query({ q: 'tai nghe', type: 'product', max_price: 300000, sort: 'price_asc', page_size: 5 })
      .set({ Authorization: `Bearer ${login.body.token}` })
      .expect(200);
    expect(r.body.object).toBe('list');
    expect(r.body.data.length).toBeLessThanOrEqual(5);
    expect(r.body.data.every((d: { price: { max: number }; sample: boolean }) => d.price.max <= 300000 && d.sample)).toBe(true);
    expect(r.body.data[0]).not.toHaveProperty('keywords');
    expect(r.body.facets.platform.length).toBeGreaterThan(0);
    await request(app).get('/api/catalog/search').query({ q: 'x' }).expect(401);
    await request(app).get('/api/catalog/search').query({ type: 'car' }).set({ Authorization: `Bearer ${login.body.token}` }).expect(400);
  });

  it('tool trả câu tất định, thẻ, và mọi giá nằm trong amounts cho numberGuard', async () => {
    const tool = AGENT_TOOLS.find((t) => t.name === 'search_catalog')!;
    const out = await tool.run({ query: 'kem chống nắng', max_price: 300000 }, {} as never);
    expect(out.final!.cards!.length).toBeGreaterThan(0);
    for (const c of out.final!.cards!) expect(out.amounts).toContain(c.price_max);
    expect(out.final!.reply).toContain('danh sách món mẫu');
  });
});
