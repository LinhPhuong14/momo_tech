import type { DashboardResponse } from '@app/shared';

/**
 * Snapshot dashboard của seed demo1/demo2 (chụp từ API memory, ngày 29/11/2026).
 * Chỉ dùng khi API không phản hồi, để demo không bao giờ trắng màn.
 * Seed đổi thì chụp lại: GET /api/dashboard sau POST /api/demo/clone.
 */
export const SNAPSHOT: Record<'demo1' | 'demo2', Omit<DashboardResponse, 'month'>> = {
  demo1: {
    totalLimit: 6300000,
    totalSpent: 4900000,
    categories: [
      {
        key: "bills",
        label: "Hóa đơn & Tiện ích",
        icon: "receipt",
        priority: 3,
        limit: 1200000,
        spent: 1150000,
        remaining: 50000,
        pct: 0.958,
        status: "danger",
        hasAlert: false
      },
      {
        key: "food",
        label: "Ăn uống",
        icon: "utensils",
        priority: 2,
        limit: 2000000,
        spent: 1760000,
        remaining: 240000,
        pct: 0.88,
        status: "warning",
        hasAlert: false
      },
      {
        key: "shopping",
        label: "Mua sắm",
        icon: "shopping-bag",
        priority: 1,
        limit: 1500000,
        spent: 1250000,
        remaining: 250000,
        pct: 0.833,
        status: "warning",
        hasAlert: false
      },
      {
        key: "transport",
        label: "Di chuyển",
        icon: "car",
        priority: 3,
        limit: 800000,
        spent: 520000,
        remaining: 280000,
        pct: 0.65,
        status: "green",
        hasAlert: false
      },
      {
        key: "other",
        label: "Khác",
        icon: "more-horizontal",
        priority: 2,
        limit: 300000,
        spent: 120000,
        remaining: 180000,
        pct: 0.4,
        status: "green",
        hasAlert: false
      },
      {
        key: "entertainment",
        label: "Giải trí",
        icon: "film",
        priority: 1,
        limit: 500000,
        spent: 100000,
        remaining: 400000,
        pct: 0.2,
        status: "green",
        hasAlert: false
      }
    ]
  },
  demo2: {
    totalLimit: 6300000,
    totalSpent: 4265000,
    categories: [
      {
        key: "bills",
        label: "Hóa đơn & Tiện ích",
        icon: "receipt",
        priority: 3,
        limit: 1200000,
        spent: 1150000,
        remaining: 50000,
        pct: 0.958,
        status: "danger",
        hasAlert: false
      },
      {
        key: "food",
        label: "Ăn uống",
        icon: "utensils",
        priority: 2,
        limit: 2000000,
        spent: 1535000,
        remaining: 465000,
        pct: 0.768,
        status: "warning",
        hasAlert: false
      },
      {
        key: "transport",
        label: "Di chuyển",
        icon: "car",
        priority: 3,
        limit: 800000,
        spent: 500000,
        remaining: 300000,
        pct: 0.625,
        status: "green",
        hasAlert: false
      },
      {
        key: "shopping",
        label: "Mua sắm",
        icon: "shopping-bag",
        priority: 1,
        limit: 1500000,
        spent: 780000,
        remaining: 720000,
        pct: 0.52,
        status: "green",
        hasAlert: false
      },
      {
        key: "entertainment",
        label: "Giải trí",
        icon: "film",
        priority: 1,
        limit: 500000,
        spent: 240000,
        remaining: 260000,
        pct: 0.48,
        status: "green",
        hasAlert: false
      },
      {
        key: "other",
        label: "Khác",
        icon: "more-horizontal",
        priority: 2,
        limit: 300000,
        spent: 60000,
        remaining: 240000,
        pct: 0.2,
        status: "green",
        hasAlert: false
      }
    ]
  }
};

export const DEMO_USERS = {
  demo1: { name: 'Minh Anh', scene: 'Đang chi quá tay', hint: 'Thêm 390.000đ vào Ăn uống để thấy Ví lo lắng và gợi ý chuyển bớt tiền từ mục khác.' },
  demo2: { name: 'Quang Huy', scene: 'Đang giữ chuỗi ngày', hint: '6 ngày liền chi đúng mục tiêu, Ví đang ăn mừng.' },
} as const;

/** Streak theo seed, chỉ dùng khi chạy bản dựng sẵn (API không phản hồi). Online lấy từ GET /api/streak. */
export const DEMO_STREAK: Record<'demo1' | 'demo2', number | null> = { demo1: null, demo2: 6 };
