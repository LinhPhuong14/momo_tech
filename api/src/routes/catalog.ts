import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { CatalogItemView, CatalogSearchResponse } from '@app/shared';
import { CATALOG_VERSION, searchCatalog, type CatalogItem } from '../services/catalogSearch';

const csv = <T extends string>(values: readonly [T, ...T[]]) =>
  z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(values)).optional());

const Query = z.object({
  q: z.string().max(200).optional().default(''),
  type: csv(['food', 'grocery', 'product']),
  platform: csv(['grabfood', 'shopeefood', 'shopee', 'tiktokshop', 'lazada']),
  category: z
    .string()
    .max(200)
    .optional()
    .transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined)),
  max_price: z.coerce.number().int().positive().max(1_000_000_000).optional(),
  min_price: z.coerce.number().int().nonnegative().max(1_000_000_000).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  in_stock: z.enum(['true', 'false']).optional(),
  sort: z.enum(['relevance', 'price_asc', 'price_desc', 'rating', 'popular', 'budget_fit']).optional(),
  diverse: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).max(500).optional(),
  page_size: z.coerce.number().int().min(1).max(50).optional(),
});

/** Bỏ trường nội bộ (base, keywords, attributes) khỏi bản trả về. */
function view(i: CatalogItem): CatalogItemView {
  const { base: _b, keywords: _k, attributes: _a, object: _o, ...rest } = i;
  return rest;
}

/**
 * GET /api/catalog/search: tìm trong catalog mẫu ~5.000 món và sản phẩm.
 * Ví dụ: `?q=phở&type=food&max_price=80000&sort=budget_fit&page=1&page_size=20`.
 */
export function catalogRouter(auth: RequestHandler): Router {
  const r = Router();
  r.get('/catalog/search', auth, (req, res) => {
    const p = Query.parse(req.query);
    const out = searchCatalog({
      q: p.q,
      types: p.type,
      platforms: p.platform,
      categories: p.category,
      maxPrice: p.max_price,
      minPrice: p.min_price,
      minRating: p.min_rating,
      inStockOnly: p.in_stock === 'true',
      sort: p.sort,
      diverse: p.diverse === 'true',
      page: p.page,
      pageSize: p.page_size,
    });
    const body: CatalogSearchResponse = {
      object: 'list',
      api_version: CATALOG_VERSION,
      query: out.query,
      total: out.total,
      page: out.page,
      page_size: out.page_size,
      has_more: out.has_more,
      took_ms: out.took_ms,
      facets: out.facets,
      data: out.hits.map((h) => ({ ...view(h.item), score: Math.round(h.score * 100) / 100, matched: h.matched })),
    };
    res.json(body);
  });
  return r;
}
