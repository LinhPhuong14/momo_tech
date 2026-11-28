import type { CategoryKey } from '@app/shared';

/** Link tới các màn có tham số; để chung một chỗ cho Tổng quan, tái phân bổ, gợi ý và AppShell. */
export const reallocationHref = (category: CategoryKey) => `/reallocation?category=${encodeURIComponent(category)}`;

export const suggestionsHref = (category: CategoryKey, budget?: number) =>
  `/suggestions?category=${encodeURIComponent(category)}${budget !== undefined ? `&budget=${budget}` : ''}`;
