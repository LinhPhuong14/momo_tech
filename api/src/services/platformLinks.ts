import type { PlatformKey } from '@app/shared';

/** Spec 5.6 — link nền tảng chung, dùng khi danh mục không có dữ liệu tuyển (Giải trí, Di chuyển…). */
export function platformLinks(category: string, budget: number): { platform: string; icon: PlatformKey; url: string; label: string }[] {
  switch (category) {
    case 'food':
      return [
        { platform: 'Grab Food', icon: 'grabfood', url: 'https://food.grab.com/vn/vi/', label: 'Mở Grab Food' },
        { platform: 'ShopeeFood', icon: 'shopeefood', url: 'https://shopeefood.vn/', label: 'Mở ShopeeFood' },
      ];
    case 'shopping':
      return [
        { platform: 'Shopee', icon: 'shopee', url: `https://shopee.vn/search?maxPrice=${budget}`, label: 'Mở Shopee' },
        { platform: 'TikTok Shop', icon: 'tiktok', url: 'https://www.tiktok.com/shop', label: 'Mở TikTok Shop' },
      ];
    case 'entertainment':
      return [
        { platform: 'CGV', icon: 'cgv', url: 'https://www.cgv.vn/', label: 'Mở CGV' },
        { platform: 'Tiki', icon: 'tiki', url: 'https://tiki.vn/', label: 'Mở Tiki' },
      ];
    case 'transport':
      return [
        { platform: 'Grab', icon: 'grab', url: 'https://www.grab.com/vn/transport/', label: 'Mở Grab' },
        { platform: 'Be', icon: 'be', url: 'https://be.com.vn/', label: 'Mở Be' },
      ];
    default:
      return [];
  }
}
