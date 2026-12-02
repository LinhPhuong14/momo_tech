import { normalizeVN } from '../lib/text';

/**
 * "Ví làm được những gì" (QC 02/12, phản hồi demo): trước đây bị coi là ngoài phạm vi, trong khi giám khảo gần như chắc chắn
 * hỏi câu này. Trả lời bằng các việc app làm được thật, kèm câu thử ngay.
 */
const ASK =
  /\b(vi|ban|em|app|ung dung|tro ly|cau)\b.*\b(lam (duoc )?(nhung )?(gi|viec gi)|giup (duoc )?(gi|nhung gi|viec gi)|co (nhung )?(tinh nang|chuc nang) (gi|nao)|biet lam gi|dung (de )?lam gi)\b|^(co )?(nhung )?(tinh nang|chuc nang)( gi| nao)?\b/;
// "Hướng dẫn sử dụng", "dùng app thế nào" đã có câu làm quen riêng (bắt đầu từ Đặt ngân sách), không lấy ở đây

export function isCapabilitiesAsk(message: string): boolean {
  const n = normalizeVN(message);
  return n.split(' ').length <= 14 && ASK.test(n);
}

export const CAPABILITIES_REPLY =
  'Ví giúp bạn chi tiêu không quá tay: ghi khoản chi bằng một câu nhắn hay giọng nói ("trà sữa 45k"), tự xếp vào mục; theo dõi ngân sách từng mục, báo khi sắp vượt và gợi ý bù từ mục còn dư; dự báo cuối tháng và tính thử trước khi mua ("nếu mua giày 800k thì sao", "mua laptop 15 triệu trả góp 6 tháng"); gợi ý ăn gì vừa túi tiền; chia tiền nhóm và quỹ chung; giữ chuỗi ngày chi trong mức. Bạn thử hỏi "tháng này còn bao nhiêu?" nhé.';
