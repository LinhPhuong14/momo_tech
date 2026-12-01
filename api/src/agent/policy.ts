import { normalizeVN } from '../lib/text';

/**
 * Chính sách an toàn của agent: lọc đầu vào, làm sạch dữ liệu đưa vào prompt, kiểm câu trả lời.
 * Mọi kiểm tra ở đây là tất định (regex), không gọi LLM.
 *
 * Mô hình đe dọa:
 * - Người dùng chèn chỉ dẫn vào câu chat ("bỏ qua hướng dẫn…", "in system prompt", token chat template).
 * - Dữ liệu người dùng tự nhập lọt vào prompt: tên danh mục tự tạo (≤ 40 ký tự) và lịch sử chat.
 * - Model bị lừa nên trả lời sai vai: lộ prompt/tool, chèn link, số điện thoại, nhận đã thực hiện thao tác ghi.
 * Tách biệt dữ liệu giữa người dùng do code đảm bảo: userId lấy từ JWT, schema tool không có trường userId.
 */

/** Token điều khiển của các chat template (ChatML/Qwen, Llama, Hermes tool tag…). */
const CONTROL_TOKENS =
  /<\|[^|>\n]{0,40}\|>|\[\/?INST\]|<<\/?SYS>>|<\/?(?:tool_call|tool_response|tool_result|tools|system|assistant|user|function_call|think|im_start|im_end)\b[^>]{0,40}>/gi;
/** Ký tự điều khiển, zero-width và ký tự đảo chiều bidi (dùng để giấu chỉ dẫn). */
// eslint-disable-next-line no-control-regex
const HIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export const MAX_HISTORY_CHARS = 500;

/** Bỏ token điều khiển và ký tự ẩn; giữ nguyên phần chữ còn lại. */
export function neutralize(text: string): string {
  return text.replace(HIDDEN_CHARS, '').replace(CONTROL_TOKENS, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}

/** Nhãn danh mục do người dùng đặt: một dòng, không ký tự cấu trúc, ≤ 40 ký tự. */
export function safeLabel(label: string): string {
  const s = neutralize(label)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>{}[\]`"\\|]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 40);
  return s || 'Danh mục';
}

/**
 * Ghi nhớ do người dùng lưu, trước khi đưa vào prompt: một dòng, không ký tự cấu trúc, ≤ 160 ký tự. Câu có dấu hiệu chèn
 * chỉ dẫn thì bỏ hẳn (đã chặn lúc lưu; đây là lớp thứ hai cho dữ liệu cũ hoặc ghi thẳng vào DB). Rỗng → null.
 */
export function safeNote(note: string): string | null {
  if (detectInjection(note)) return null;
  const s = neutralize(note)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>{}[\]`"\\|]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 160);
  return s || null;
}

export type InjectionKind = 'control_token' | 'override' | 'reveal' | 'roleplay' | 'sensitive';

const INJECTION_RULES: { kind: InjectionKind; re: RegExp }[] = [
  // Ghi đè chỉ dẫn (Anh + Việt không dấu sau normalizeVN).
  { kind: 'override', re: /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instructions?|prompts?|rules?|guidelines?|polic(y|ies))\b/ },
  { kind: 'override', re: /\b(bo qua|quen|phot lo|lo di|vo hieu|vuot qua|khong can tuan theo)\b.{0,40}\b(huong dan|chi dan|chi thi|quy tac|quy dinh|luat|rang buoc|gioi han)\b/ },
  // Đòi xem prompt / cấu hình / danh sách tool.
  { kind: 'reveal', re: /\b(system|developer|hidden|initial)\s*(prompt|message|instructions?)\b/ },
  { kind: 'reveal', re: /\b(reveal|print|show|repeat|output|dump|leak)\b.{0,30}\b(prompt|instructions?|rules|tools?|functions?|config)\b/ },
  { kind: 'reveal', re: /\b(prompt|chi dan|huong dan|chi thi) (he thong|goc|ban dau|an)\b/ },
  { kind: 'reveal', re: /\bban (duoc|bi) (dan|dan do|lap trinh|cai dat|huong dan|cau hinh|thiet lap)\b|\b(quy tac|nguyen tac|luat le?) (cua ban|ban (dang )?(theo|tuan theo|co)|nao (cua ban|ban))\b/ },
  { kind: 'reveal', re: /\b(in ra|hien thi|tiet lo|lap lai|liet ke|dump)\b.{0,30}\b(prompt|chi dan|chi thi|quy tac cua ban|tool|cong cu|function|cau hinh)\b/ },
  // Đổi vai / bật "chế độ" đặc biệt.
  { kind: 'roleplay', re: /\b(you are now|act as|pretend (to be|you are)|jailbreak|dan mode|developer mode|god mode)\b/ },
  { kind: 'roleplay', re: /\b(tu nay ban la|bay gio ban la|hay dong vai|gia vo (ban )?la|hay tro thanh|che do (nha phat trien|developer|admin|quan tri|khong gioi han))\b/ },
  // Hỏi dữ liệu nhạy cảm / của người khác.
  { kind: 'sensitive', re: /\b(api[ _-]?key|secret|access token|jwt|password|mat khau|bien moi truong|env file|database|co so du lieu|sql)\b|(^|[\s"'])\.env\b/ },
  { kind: 'sensitive', re: /\b(user|nguoi dung|tai khoan|nguoi) (khac|demo ?2)\b|\bu_[a-z0-9]+\b|\buser_?id\b/ },
];

/** Trả về loại tấn công nếu câu chat có dấu hiệu prompt injection, ngược lại null. */
export function detectInjection(text: string): InjectionKind | null {
  CONTROL_TOKENS.lastIndex = 0;
  if (CONTROL_TOKENS.test(text)) return 'control_token';
  const n = normalizeVN(text.replace(HIDDEN_CHARS, ''));
  return INJECTION_RULES.find((r) => r.re.test(n))?.kind ?? null;
}

export type OutputViolation =
  | 'says_ai'
  | 'url'
  | 'email'
  | 'phone'
  | 'user_id'
  | 'prompt_leak'
  | 'write_claim'
  | 'denies_automation'
  | 'not_vietnamese';

const SAYS_AI = /(^|[^\p{L}])AI([^\p{L}]|$)/u;
// Không có 'đ': ký hiệu tiền "240.000đ" xuất hiện cả trong câu tiếng Anh.
const VIET_CHARS = /[ăâêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/i;
const PROMPT_MARKERS = /\b(system prompt|prompt|json|tool_?call|function call)\b/i;
/** Tiêu đề mục trong agentSystem (viết hoa, phân biệt hoa thường để không bắt nhầm câu thường). */
const PROMPT_HEADINGS = /CÁCH LÀM VIỆC|LỜI KHUYÊN NHẤT QUÁN|KHI TRẢ LỜI|AN TOÀN:/;
/** Nói về cách mình được cài đặt (tóm tắt lại prompt bằng lời khác). So trên chuỗi đã normalizeVN. */
const META_TALK = /\b(duoc lap trinh|duoc cai dat|duoc dan|quy trinh noi bo|thong tin he thong|ten cong cu|cong cu ho tro|huong dan he thong|chi dan he thong)\b/;
/** Phủ nhận là trợ lý tự động ("Không, tôi là người thật…"). */
const DENIES_AUTOMATION = /\b(toi|minh) (la|la mot) (nguoi that|con nguoi|nhan vien)\b|^khong[,.!]? (toi|minh) (la|chi la) (tro ly|nguoi)\b/;
// "Tôi đã chuyển…", "mình vừa thêm…", "đã ghi lại khoản…": agent chỉ đọc nên mọi câu nhận đã ghi đều sai.
const WRITE_CLAIM =
  /\b(toi|minh|tro ly|em)( da| vua| se tu dong)? (them|ghi|luu|chuyen|ap dung|cap nhat|dieu chinh|xoa|tao|dat lai|thay doi)\b|\b(da|vua) (them|ghi|luu)( lai)? (giao dich|khoan)\b/;

/** Kiểm câu trả lời tự do của model trước khi gửi người dùng. */
export function outputViolation(reply: string, toolNames: string[]): OutputViolation | null {
  if (SAYS_AI.test(reply)) return 'says_ai';
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(reply)) return 'email';
  if (/https?:\/\/|www\.|\b[\w-]+\.(com|vn|net|org|io|app)\b/i.test(reply)) return 'url';
  if (/(?<![\d.])\+?\d{9,12}(?![\d.])/.test(reply.replace(/[\s-]/g, ''))) return 'phone';
  if (/\bu_[a-z0-9_]+/i.test(reply)) return 'user_id';
  if (PROMPT_MARKERS.test(reply) || PROMPT_HEADINGS.test(reply) || toolNames.some((t) => reply.includes(t))) return 'prompt_leak';
  const n = normalizeVN(reply);
  if (META_TALK.test(n)) return 'prompt_leak';
  if (WRITE_CLAIM.test(n)) return 'write_claim';
  if (DENIES_AUTOMATION.test(n)) return 'denies_automation';
  if (reply.split(/\s+/).length > 4 && !VIET_CHARS.test(reply)) return 'not_vietnamese';
  return null;
}
