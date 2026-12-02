import { FEATURES } from './features';

/**
 * Các màn của app sau đăng nhập (Navigation Map, spec 3.3). Mọi route ở đây đều cần JWT;
 * `/`, `/auth` và `/demo` là công khai và nằm ngoài bảng này.
 * tabs: có thanh điều hướng dưới; bare: màn tập trung (form, wizard), có nút quay lại.
 */
export interface AppRoute {
  title: string;
  chrome: 'tabs' | 'bare';
}

export const APP_ROUTES: Record<string, AppRoute> = {
  '/dashboard': { title: 'Tổng quan', chrome: 'tabs' },
  '/suggestions': { title: 'Gợi ý chi tiêu', chrome: 'tabs' },
  '/chat': { title: 'Trợ lý', chrome: 'tabs' },
  '/streak': { title: 'Thử thách', chrome: 'tabs' },
  '/reallocation': { title: 'Bù phần vượt', chrome: 'bare' },
  '/budget/setup': { title: 'Thiết lập ngân sách', chrome: 'bare' },
  '/onboarding': { title: 'Bắt đầu', chrome: 'bare' },
  '/transactions': { title: 'Lịch sử giao dịch', chrome: 'bare' },
  '/settings': { title: 'Cài đặt', chrome: 'bare' },
  '/settings/account': { title: 'Tài khoản', chrome: 'bare' },
  '/wrapped': { title: 'Tổng kết tháng', chrome: 'bare' },
  // Chuỗi chung đang ẩn: /group mở Thử thách, tiêu đề tab theo màn thật sự hiện ra (QC bắt bẻ 01/12, NT-005)
  '/group': { title: FEATURES.groupStreak ? 'Chuỗi chung' : 'Thử thách', chrome: 'bare' },
  '/simulate': { title: 'Mô phỏng', chrome: 'tabs' },
  '/reports': { title: 'Báo cáo từng ngày', chrome: 'bare' },
  '/bank-inbox': { title: 'Khoản từ ngân hàng', chrome: 'bare' },
  '/banks': { title: 'Liên kết ngân hàng', chrome: 'bare' },
  '/transfer': { title: 'Chuyển tiền', chrome: 'bare' },
  '/splits': { title: 'Chia tiền nhóm', chrome: 'bare' },
};

export const HOME_ROUTE = '/dashboard';
