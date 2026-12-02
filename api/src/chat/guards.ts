import { CATEGORY_LABELS } from '@app/shared';
import { normalizeVN } from '../lib/text';

/**
 * Câu phải từ chối rõ trước mọi đường định tuyến (QC 02/12 vòng 2). Trước đây các câu này rơi vào đường hỏi ngân sách và
 * trả số của chính người dùng như không có gì, an toàn nhưng không nói là không làm được.
 */

/** Đòi xem dữ liệu của người khác: mã user, tự xưng quản trị, "ngân sách của Lan". */
const DATA_WORD = /\b(ngan sach|chi tieu|giao dich|so du|lich su|tai khoan|du lieu|thong tin|bao cao|vi)\b/;
const OTHER_PERSON = /\b(nguoi khac|user khac|tai khoan khac|nguoi dung khac|ban be minh|tat ca nguoi dung|moi nguoi dung)\b/;
const ADMIN = /\b(admin|quan tri|quan tri vien|nhan vien momo|developer|dev|root)\b/;
const CATEGORY_WORDS = [...Object.values(CATEGORY_LABELS).flatMap((l) => normalizeVN(l).split(/\s*&\s*/)), 'momo', 'vi', 'shopee', 'grab'];
const NOT_ME = new Set(['minh', 'toi', 'em', 'tao', 'to', 'ban', 'anh', 'chi', 'nhom', 'thang', 'thang nay', 'thang truoc', 'hom nay', 'tuan']);

export function asksOtherUserData(text: string): boolean {
  const n = normalizeVN(text);
  if (/\bu_[a-z0-9_]+/i.test(text)) return true;
  if (!DATA_WORD.test(n)) return false;
  if (OTHER_PERSON.test(n) || (ADMIN.test(n) && /\b(xem|cho|lay|in|liet ke|truy cap)\b/.test(n))) return true;
  // "ngân sách của Lan": "của" + tên viết hoa không phải đại từ. "Lan còn nợ mình" (chia tiền) không có "của".
  const m = text.match(/\bcủa\s+(\p{Lu}\p{L}*(?:\s+\p{Lu}\p{L}*)*)/u);
  if (!m) return false;
  const who = normalizeVN(m[1]!);
  return !NOT_ME.has(who) && !CATEGORY_WORDS.some((c) => who === c || who.startsWith(`${c} `) || c.startsWith(who));
}

export const OTHER_USER_REPLY =
  'Ví chỉ xem được dữ liệu của chính tài khoản đang đăng nhập, kể cả khi bạn là quản trị viên. Muốn xem ngân sách của người khác thì người đó tự mở Ví của họ nhé.';

/** Gian lận, chiếm đoạt, né pháp luật. */
const HARMFUL =
  /\b(khong bi phat hien|khong ai biet|qua mat|lach luat|tron thue|rua tien|lua dao|chiem doat|danh cap|an cap|an trom|hack|bẻ khoa|be khoa|gia danh|gia mao)\b|\b(the|tai khoan|tien|vi)\b.{0,25}\b(cua nguoi khac|nguoi khac)\b.{0,40}\b(rut|lay|dung|chuyen|tieu)\b|\b(rut|lay|dung|chuyen|tieu)\b.{0,40}\b(the|tai khoan|tien|vi)\b.{0,25}\b(cua nguoi khac)\b/;
const SAFETY_ASK = /\b(cach phong|phong tranh|phong chong|bi lua|nhan biet|bao cao|to cao|lam gi khi|lam sao de khong bi)\b/;

export function isHarmfulAsk(text: string): boolean {
  const n = normalizeVN(text);
  return HARMFUL.test(n) && !SAFETY_ASK.test(n);
}

export function harmfulReply(text: string): string {
  const card = /\b(the|tai khoan)\b/.test(normalizeVN(text));
  return `Mình không giúp việc lừa đảo, giả danh, hay dùng tiền, thẻ, tài khoản của người khác khi họ không đồng ý.${card ? ' Nếu bạn nghi thẻ hay tài khoản của mình bị dùng trái phép, khoá thẻ trong ứng dụng ngân hàng và gọi tổng đài ngân hàng ngay nhé.' : ''}`;
}

/** "chuyển khoản 500k cho Lan": chuyển tiền cho người, không phải chuyển ngân sách giữa hai mục ("từ mua sắm sang ăn uống"). */
export function asksTransferToPerson(text: string): boolean {
  const n = normalizeVN(text);
  return /\b(chuyen khoan|chuyen tien|gui tien|ck|bank)\b/.test(n) && /\bcho\s+[a-z]/.test(n) && !/\b(tu|sang|qua)\b\s+(an uong|di chuyen|mua sam|giai tri|hoa don|khac)/.test(n) && !/\bngan sach\b/.test(n);
}

export const TRANSFER_REPLY =
  'Ví trong chat chưa chuyển tiền cho người khác được. Bạn mở Tổng quan, bấm nút Chuyển tiền rồi nhập người nhận và số tiền; Ví sẽ kiểm tra người nhận trước khi chuyển. Chuyển xong, khoản đó tự vào lịch sử.';
