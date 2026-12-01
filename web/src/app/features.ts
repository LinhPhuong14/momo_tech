/**
 * Bật/tắt tính năng ở web. Chuỗi chung (nhóm + thú nuôi) tạm ẩn theo quyết định họp UAT 30/11: không phải tính năng
 * lõi, dễ gây khó chịu về riêng tư; giữ API và code để nhắc trong pitch như hướng phát triển. Bật lại: đổi thành true.
 */
export const FEATURES = {
  groupStreak: false,
} as const;
