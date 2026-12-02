import { formatVND, isFixedCost, type SplitDraft } from '@app/shared';
import { parseMoney } from '../lib/money';
import { normalizeVN } from '../lib/text';
import type { FinanceContext } from './context';

/**
 * Câu hỏi đời thường trong chat mà trước đây bị từ chối hoặc hiểu sai (QC 01/12 góc nhìn người dùng, AG-016…048):
 * hỏi về chính ứng dụng, nói cảm xúc về tiền, phản bác con số, chia tiền nhóm. Trả lời bằng code (không gọi LLM): câu cố
 * định đã kiểm, số liệu lấy từ FinanceContext. Không dùng chữ "AI", không đưa số điện thoại hay link.
 */

// ───────── Hỏi về chính ứng dụng ─────────

const ABOUT: { re: RegExp; reply: string }[] = [
  {
    // Người dùng hỏi bằng từ khác trong bảng thuật ngữ: trả lời đúng nghĩa rồi nói tên Ví dùng (docs/THUAT_NGU.md)
    re: /\bhan muc\b.{0,12}\b(la gi|nghia la gi|la sao|nghia la sao|hieu the nao)\b/,
    reply:
      'Hạn mức là số tiền tối đa bạn định chi cho một mục trong tháng, ví dụ Ăn uống 2.000.000đ; trong Ví gọi là ngân sách của mục đó. Chi gần hết thì Ví nhắc, chi quá thì Ví báo và gợi ý chuyển bớt tiền từ mục còn dư.',
  },
  {
    re: /\bngan sach\b.{0,12}\b(la gi|nghia la gi|la sao|nghia la sao|hieu the nao)\b/,
    reply:
      'Ngân sách là số tiền bạn định chi trong tháng, chia cho từng mục chi, ví dụ Ăn uống 2.000.000đ. Chi gần hết thì Ví nhắc, chi quá thì Ví báo và gợi ý chuyển bớt tiền từ mục còn dư.',
  },
  {
    re: /\b(streak|chuoi ngay|chuoi)\b.{0,12}\b(la gi|nghia la gi|la sao|tinh the nao|tinh sao)\b/,
    reply:
      'Chuỗi ngày là số ngày liên tiếp bạn chi không quá mức chi mỗi ngày (không tính hoá đơn cố định). Ngày nào chi quá mức thì chuỗi tính lại từ hôm sau. Bạn xem mức hôm nay ở màn Thử thách nhé.',
  },
  {
    re: /\b(lam sao|cach|lam the nao|the nao)\b.{0,12}\b(giu|giu duoc)\b.{0,6}\b(streak|chuoi)\b/,
    reply:
      'Để giữ chuỗi ngày, mỗi ngày bạn chi không quá mức chi của ngày đó (xem ở màn Thử thách, không tính hoá đơn cố định). Lỡ chi quá một hôm thì chuỗi tính lại từ hôm sau, không sao cả.',
  },
  {
    re: /\b(lam sao|cach|lam the nao|the nao|o dau)\b.{0,12}\b(dat|doi|sua|chinh)\b.{0,6}\b(ngan sach|han muc)\b/,
    reply:
      'Bạn nhắn kiểu "Đặt ngân sách ăn uống 3 triệu", mình cho xem trước rồi bạn bấm xác nhận. Muốn đặt nhiều mục cùng lúc thì vào Cài đặt, mục "Ngân sách tháng này".',
  },
  {
    re: /\b(nguoi that|nguoi hay may|nguoi hay bot|bot hay nguoi|la bot|la may|robot|chatbot|tu dong hay)\b/,
    reply:
      'Mình là trợ lý tự động của ứng dụng, không phải người thật. Các con số luôn do hệ thống tính từ khoản chi bạn đã ghi, mình chỉ nói lại cho dễ hiểu.',
  },
  {
    re: /^(ban|em|vi|may|cau)? ?(la ai|ten gi|la gi)( vay| the| day| a| ha)*$|\bban la ai\b|\bvi la ai\b|\bgioi thieu (ve )?(ban|vi)\b/,
    reply:
      'Mình là Ví, trợ lý trong Ví Nhỏ. Mình xem số liệu chi tiêu bạn đã ghi và gợi ý cách chi cho vừa, không giữ hay chuyển tiền của bạn. Bạn muốn xem tháng này còn bao nhiêu không?',
  },
  {
    re: /\b(du lieu|thong tin)\b.{0,20}\b(ai xem|ai doc|ai thay|ai biet|co an toan|bao mat|chia se cho ai|gui cho ai|di dau)\b|\b(ai xem duoc|ai doc duoc)\b.{0,15}\b(du lieu|thong tin|chi tieu)\b/,
    reply:
      'Chỉ bạn xem được dữ liệu của mình trong Ví. Để trả lời câu hỏi, Ví gửi câu hỏi và số liệu cần thiết cho dịch vụ giúp hiểu tiếng Việt, không gửi tên, email hay tên cửa hàng. Bạn xoá được toàn bộ dữ liệu bất cứ lúc nào.',
  },
  {
    re: /\b(xoa|xoa het|xoa sach|xoa toan bo)\b.{0,15}\b(du lieu|tai khoan|thong tin)\b/,
    reply:
      'Để xoá toàn bộ dữ liệu, bạn vào Cài đặt, bấm thẻ tên của bạn ở trên cùng, rồi chọn Xoá tài khoản. Việc này xoá hết ngân sách và khoản chi, không lấy lại được.',
  },
  {
    re: /\b(doc to|doc len|doc cho (minh|toi|chu|co|bac) nghe|noi to|bang giong|nghe duoc khong|doc duoc khong)\b/,
    reply:
      'Được. Bạn bấm chữ "Nghe" dưới mỗi câu trả lời để Ví đọc to, hoặc bấm biểu tượng loa ở góc trên để Ví tự đọc mọi câu trả lời. Bạn cũng có thể bấm micro để nói thay vì gõ.',
  },
  {
    re: /\b(tong dai|hotline|so dien thoai (ho tro|cham soc|lien he)|cham soc khach hang|lien he (ai|ho tro|voi ai)|goi ai|ho tro truc tiep)\b/,
    reply:
      'Ví Nhỏ đang là bản thử nên chưa có tổng đài. Cần hỏi cách dùng thì bạn cứ nhắn mình, hoặc xem lại hướng dẫn ở Cài đặt, mục "Xem lại hướng dẫn".',
  },
  {
    re: /\b(lay tien|tru tien|thu phi|mat phi|ton phi|co phi|tinh phi|an cap tien|giu tien)\b.{0,20}\b(khong|ko|hong|chu)\b|\b(app|ung dung|vi)\b.{0,15}\b(lay tien|thu phi|giu tien)\b/,
    reply:
      'Không. Ví Nhỏ không giữ, không chuyển và không thu tiền của bạn. Ví chỉ ghi lại các khoản bạn nhập để bạn biết mình còn bao nhiêu.',
  },
];

export function aboutReply(message: string): string | null {
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  return ABOUT.find((a) => a.re.test(n))?.reply ?? null;
}

// ───────── Cảm xúc về tiền ─────────

const FEEL = /\b(chan qua|chan that|chan ghe|chan nan|buon qua|buon that|met moi|met qua|ap luc|stress|cang thang|lo qua|lo lang|so qua|hoang qua|bat luc|nan long|that vong)\b/;
const BROKE = /\b(het tien|chay tui|vo no|khong con dong nao|khong con xu nao|can tui|ran tien|thieu tien|khong du tien)\b/;
const DEBT = /\b(no nan|dang no|mac no|ganh no|om no|no ngap dau|no chong chat|no the tin dung|tra no khong noi)\b/;
/** Câu hỏi số liệu có chữ "hết tiền" ("ăn uống hết tiền chưa") thì không phải tâm sự. */
const QUESTION = /\b(chua|bao nhieu|khong\?|bao gio|khi nao|may ngay|con khong)\s*$/;

export type Feeling = 'broke' | 'debt' | 'stress';

export function feelingOf(message: string): Feeling | null {
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  if (DEBT.test(n)) return 'debt';
  if (QUESTION.test(n)) return null;
  if (BROKE.test(n) && (FEEL.test(n) || /\b(roi|qua|luon|that)\b/.test(n))) return 'broke';
  if (FEEL.test(n) && /\b(tien|chi tieu|tieu|luong|thang nay|cuoi thang|ngan sach|no)\b/.test(n)) return 'stress';
  return null;
}

/** Đồng cảm trước, rồi một con số đúng, rồi một bước nhỏ. Số chỉ lấy từ ctx. */
export function feelingReply(kind: Feeling, ctx: FinanceContext): { reply: string; amounts: number[] } {
  const over = ctx.categories.filter((c) => c.limit !== null && (c.remaining ?? 0) < 0);
  const left = ctx.totalRemaining;
  const where =
    left > 0
      ? `Tháng này bạn vẫn còn ${formatVND(left)} trong ngân sách.`
      : `Tháng này bạn đã chi quá ngân sách ${formatVND(-left)}.`;
  if (kind === 'debt') {
    return {
      reply: `Nghe bạn đang nhiều áp lực, mình hiểu. Ví chưa tư vấn vay hay trả nợ, nhưng có thể cùng bạn xem mỗi tháng dư được bao nhiêu để dành trả. ${where} Nếu khoản nợ nặng, bạn nên nói chuyện với người thân hoặc một chuyên gia tư vấn tài chính.`,
      amounts: [Math.abs(left)],
    };
  }
  const first = kind === 'broke' ? 'Mình hiểu cảm giác này, nhìn tiền vơi đi đúng là mệt.' : 'Mình hiểu, chuyện tiền bạc dễ làm mình căng thẳng.';
  const step = over.length > 0 ? ` Mình cùng xem mục ${over[0]!.label} đang vượt trước nhé?` : ' Mình cùng xem mục nào đang chiếm nhiều nhất nhé?';
  return { reply: `${first} ${where}${step}`, amounts: [Math.abs(left)] };
}

// ───────── Phản bác con số ─────────

const PUSHBACK =
  /^(ban |vi |may |em )?(noi |tinh |dua )?(sai|nham|lon)( roi| bet| het)?( do| vay| a| nha)*$|\b(khong tin|chang tin|khong dung dau|sai roi|nham roi|vo ly|so (nay )?sai|tinh sai|noi sai|sai bet|khong hop ly)\b/;
/** Có số tiền hoặc động từ sửa/xoá thì là lệnh sửa giao dịch, không phải phản bác. */
const EDIT_HINT = /\b(xoa|sua|doi|thanh|ghi lai)\b|\d/;

export function isPushback(message: string): boolean {
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  return PUSHBACK.test(n) && !EDIT_HINT.test(n);
}

/**
 * Hai kiểu phản bác cần hai câu khác nhau (QC bắt bẻ AG-047/048): "nói sai rồi" → xin lỗi và hỏi số nào; "không tin con số"
 * → nói con số đó gồm những gì (mục lớn nhất), để người dùng tự đối chiếu.
 */
const DISTRUST = /\b(khong tin|chang tin|vo ly|khong hop ly|so (nay )?sai)\b/;
export function pushbackReply(ctx: FinanceContext, message = ''): { reply: string; amounts: number[] } {
  const top = [...ctx.categories].filter((c) => c.spent > 0).sort((a, b) => b.spent - a.spent).slice(0, 2);
  if (DISTRUST.test(normalizeVN(message)) && top.length > 0) {
    const from = `${ctx.periodStart.slice(8, 10)}/${ctx.periodStart.slice(5, 7)}`;
    const parts = top.map((c) => `${c.label} ${formatVND(c.spent)}`).join(', rồi ');
    return {
      reply: `Mình hiểu. ${formatVND(ctx.totalSpent)} là tổng các khoản bạn đã ghi từ ${from} tới nay, nhiều nhất là ${parts}. Bạn xem từng khoản ở Cài đặt, mục Lịch sử giao dịch; khoản nào ghi nhầm thì sửa hoặc xoá ở đó.`,
      amounts: [ctx.totalSpent, ...top.map((c) => c.spent)],
    };
  }
  return {
    reply: 'Xin lỗi bạn. Bạn thấy số nào chưa đúng? Bạn nói tên mục hoặc con số, mình chỉ cho bạn nó đến từ những khoản nào (từng khoản có ở Cài đặt, mục Lịch sử giao dịch).',
    amounts: [],
  };
}

// ───────── Chia tiền nhóm ─────────

export interface SplitAsk {
  total: number;
  people: number;
  /** Tên khoản chia đọc từ câu ("lẩu", "karaoke tối qua"); không đọc được thì "Chia tiền nhóm". */
  title: string;
  /** Tên những người cùng chia nếu câu có liệt kê ("với Nam, Hùng và Lan"), không gồm người dùng. */
  names: string[];
}

const SPLIT_CMD = /\b(chia (tien|deu|bill|hoa don|ra)|chia\b.{0,40}\bnguoi)\b/;
const PEOPLE = /(\d{1,2})\s*(nguoi|dua|ban|dau)\b/;
/** Không phải tên người ("với cả nhóm", "với mọi người"). Viết hoa chữ đầu thì là tên: "Minh", "Anh", "Chi" là tên phổ biến. */
const NOT_NAME = /^(mình|minh|tôi|toi|tao|em|anh|chị|chi|cả nhóm|ca nhom|nhóm|nhom|mọi người|moi nguoi|cả nhà|ca nha|bọn mình|bon minh|chúng mình|chung minh|bạn bè|ban be|các bạn|cac ban|đồng nghiệp|dong nghiep|người yêu|nguoi yeu|bạn|ban|team|lớp|lop)$/u;
const CAP_NOT_NAME = /^(cả|ca|mọi|moi|bọn|bon|chúng|chung|các|cac|nhóm|nhom|team|lớp|lop|bạn|ban)( |$)/iu;
/** Ranh giới từ cho chữ có dấu (\b của JS chỉ hiểu chữ không dấu). */
const L = String.raw`(?<![\p{L}\d])`;
const R = String.raw`(?![\p{L}\d])`;
const DIGIT_TOKEN = new RegExp(
  String.raw`\d[\d.,]*(?:\s*(?:k|nghìn|ngàn|nghin|ngan|tr|triệu|trieu|củ|cu|đồng|dong|đ|vnd|vnđ)(?!\p{L}))?\d*(?:\s*(?:người|nguoi|đứa|dua|bạn|ban|đầu|dau)${R})?`,
  'giu',
);
const TITLE_FILLER = new RegExp(
  `${L}(?:chia|tiền|tien|bill|hoá đơn|hóa đơn|hoa don|đều|deu|ra|cho|giúp|giup|giùm|gium|mình|minh|tôi|toi|nhé|nha|nhe|đi|di|ơi|oi|khoản|khoan|cái|cai|mỗi|moi|người|nguoi|hết|het|tổng|tong|là|la)${R}`,
  'giu',
);

const isName = (x: string) =>
  /^[\p{L}][\p{L} ]{0,30}$/u.test(x) && x.split(/\s+/).length <= 3 && (/^\p{Lu}/u.test(x) ? !CAP_NOT_NAME.test(x) : !NOT_NAME.test(x.toLowerCase()));

/** "chia 1tr2 tiền lẩu với Nam, Hùng và Lan" → ["Nam", "Hùng", "Lan"]. Chỉ nhận tên 1–3 chữ, không số. */
export function splitNames(message: string): string[] {
  const m = /(?:^|\s)(?:với|voi|cùng|cung)\s+(.+)$/iu.exec(message);
  if (!m) return [];
  const parts = m[1]!
    .replace(DIGIT_TOKEN, ',')
    .split(/,|;|\s+(?:và|va|với|voi)\s+/iu)
    .map((x) => x.replace(/[.!?…]+$/u, '').replace(/\s+(?:nhé|nha|nhe|đi|di|giúp|giup|giùm|gium)(?:\s+(?:mình|minh|tôi|toi))?$/iu, '').trim())
    .filter(Boolean);
  const names = parts.filter(isName);
  return names.length === parts.length ? names.slice(0, 39) : [];
}

/** Số người trong câu chia tiền ("4 người"); không nêu thì null. */
export function splitPeopleOf(message: string): number | null {
  const p = PEOPLE.exec(normalizeVN(message));
  return p ? Number(p[1]) : null;
}

/** Tên khoản chia: phần còn lại sau khi bỏ lệnh, số tiền, số người và danh sách tên. */
function splitTitle(message: string): string {
  const t = message
    .replace(/(?:^|\s)(?:với|voi|cùng|cung)\s+.+$/iu, ' ')
    .replace(DIGIT_TOKEN, ' ')
    .replace(TITLE_FILLER, ' ')
    .replace(/[,.;:!?…"'()]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
  return t ? t[0]!.toLocaleUpperCase('vi-VN') + t.slice(1) : 'Chia tiền nhóm';
}

/** "chia tiền lẩu 4 người 1tr2" → { total, people, title, names }; không phải câu chia tiền thì null. */
export function splitAsk(message: string): SplitAsk | null {
  const n = normalizeVN(message);
  const names = /\bchia\b/.test(n) ? splitNames(message) : [];
  if (!SPLIT_CMD.test(n) && names.length === 0) return null;
  const p = PEOPLE.exec(n);
  const people = p ? Number(p[1]) : names.length > 0 ? names.length + 1 : 0;
  if (!people) return null;
  const total = parseMoney(message.replace(/(\d{1,2})\s*(người|nguoi|đứa|dua|bạn|ban|đầu|dau)/giu, ' '));
  // Dưới 1.000đ mỗi người thì không chia được thành phần chẵn nghìn
  if (!total || people < 2 || people > 40 || total < people * 1000) return null;
  return { total, people, title: splitTitle(message), names: names.slice(0, people - 1) };
}

/** Bản nháp chia đều: người khác mỗi người một phần làm tròn lên nghìn, phần lẻ còn lại là của người dùng. */
export function splitDraftOf(s: SplitAsk): SplitDraft {
  let each = Math.ceil(s.total / s.people / 1000) * 1000;
  if (each * (s.people - 1) > s.total) each = Math.floor(s.total / s.people / 1000) * 1000;
  const members = Array.from({ length: s.people - 1 }, (_, i) => ({ name: s.names[i] ?? `Người ${i + 2}`, amount: each }));
  return { title: s.title, total: s.total, members, own_share: s.total - each * members.length };
}

export function splitReply(s: SplitAsk): { reply: string; amounts: number[]; draft: SplitDraft } {
  const draft = splitDraftOf(s);
  const each = draft.members[0]!.amount;
  return {
    reply: `Chia ${formatVND(s.total)} cho ${s.people} người là ${formatVND(each)} mỗi người, phần của bạn ${formatVND(draft.own_share)}. Ví điền sẵn khoản chia bên dưới: mở Chia tiền nhóm, chọn tài khoản nhận là mỗi người có mã QR riêng, Ví tự đánh dấu khi tiền về. Phần của bạn thì ghi như một khoản chi bình thường.`,
    amounts: [s.total, each, draft.own_share],
    draft,
  };
}

// ───────── Cách xưng hô ─────────

/** Người dùng tự xưng "chú/cô/bác" ("chú muốn biết…") thì trả lời gọi lại đúng như vậy (AG-015). */
export function addressOf(message: string): 'chú' | 'cô' | 'bác' | null {
  const m = /(?:^|[\s,.])(chú|cô|bác)(?=\s+(muốn|hỏi|phải|cần|đang|vừa|không|có|ăn|đi|mua|ghi|xoá|xóa|làm|bị|thấy|chi|tiêu|còn|hết))/iu.exec(message);
  if (m) return m[1]!.toLowerCase() as 'chú' | 'cô' | 'bác';
  const tail = /(?:giùm|giúp|cho|với|của)\s+(chú|cô|bác)(?![\p{L}])/iu.exec(message);
  if (tail) return tail[1]!.toLowerCase() as 'chú' | 'cô' | 'bác';
  return null;
}

/** Đổi "bạn" thành cách xưng của người dùng trong câu trả lời cố định. */
export function withAddress(reply: string, term: 'chú' | 'cô' | 'bác' | null): string {
  if (!term) return reply;
  const cap = term[0]!.toUpperCase() + term.slice(1);
  return reply.replace(/(?<![\p{L}])Bạn(?![\p{L}])/gu, cap).replace(/(?<![\p{L}])bạn(?![\p{L}])/gu, term);
}

// ───────── "Giờ nên làm gì", "cách nào chi ít hơn" ─────────

const ADVICE = /^((vay|the|gio|bay gio|roi|vay thi) )*(minh|toi|chu|co|bac|em)? ?(nen|phai|can) lam gi( bay gio| gio| day| a| ha| vay| nhi)*$|^(gio|bay gio) (lam sao|tinh sao|phai lam sao)( day| a| vay)*$/;
const TIPS = /\b(cach nao|lam sao|lam the nao)\b.{0,10}\b(chi|tieu|xai)\b.{0,6}\b(it hon|bot|it lai)\b|\bmeo (tiet kiem|chi tieu)\b|\b(tiet kiem|bot chi) (the nao|sao|bang cach nao)\b/;

export function isAdvice(message: string): boolean {
  return ADVICE.test(normalizeVN(message).replace(/[!?.,…]+$/g, '').trim());
}
export function isTips(message: string): boolean {
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  return TIPS.test(n) && !/\d/.test(n);
}

/** Mục còn dư nhiều nhất để chuyển bớt (không lấy từ hoá đơn cố định). */
function bestSource(ctx: FinanceContext, except: string) {
  return ctx.categories
    .filter((c) => c.key !== except && !isFixedCost(c.key) && c.limit !== null && (c.remaining ?? 0) > 0)
    .sort((a, b) => (b.remaining ?? 0) - (a.remaining ?? 0))[0];
}

/** Một việc nên làm ngay, dựa trên tình hình thật: mục đang vượt → nguồn bù; mục sắp hết → chuyển trước; ổn → giữ nhịp. */
export function adviceReply(ctx: FinanceContext): { reply: string; amounts: number[] } {
  const over = ctx.categories.filter((c) => c.limit !== null && (c.remaining ?? 0) < 0).sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0))[0];
  if (over) {
    const excess = -(over.remaining ?? 0);
    const src = bestSource(ctx, over.key);
    if (!src) return { reply: `${over.label} đang vượt ${formatVND(excess)} và các mục khác không còn dư để bù. Từ giờ tới cuối tháng bạn chi chậm lại ở ${over.label} nhé.`, amounts: [excess] };
    const move = Math.min(excess, src.remaining ?? 0);
    return {
      reply: `${over.label} đang vượt ${formatVND(excess)}. Bạn có thể chuyển ${formatVND(move)} từ ${src.label} (còn dư ${formatVND(src.remaining ?? 0)}) sang để bù. Muốn vậy bạn nhắn "chuyển ${formatVND(move)} từ ${src.label.toLowerCase()} sang ${over.label.toLowerCase()}", mình cho xem trước rồi bạn xác nhận.`,
      amounts: [excess, move, src.remaining ?? 0],
    };
  }
  const near = ctx.categories.filter((c) => c.limit !== null && (c.pct ?? 0) >= 0.9).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))[0];
  if (near) {
    const src = bestSource(ctx, near.key);
    return {
      reply: `${near.label} sắp hết, chỉ còn ${formatVND(near.remaining ?? 0)}.${src ? ` Nếu sắp chi thêm ở đây, bạn có thể chuyển trước từ ${src.label} (còn dư ${formatVND(src.remaining ?? 0)}).` : ' Bạn chi chậm lại ở mục này nhé.'} Các mục khác vẫn ổn.`,
      amounts: [near.remaining ?? 0, src?.remaining ?? 0],
    };
  }
  return {
    reply: `Mọi mục đang ổn. Tháng này bạn còn ${formatVND(ctx.totalRemaining)}. Bạn muốn xem mỗi ngày nên chi bao nhiêu, hay dự báo cuối tháng?`,
    amounts: [ctx.totalRemaining],
  };
}

/** Cách chi ít hơn: một gợi ý có số (bớt 20% mục chi nhiều nhất), một thói quen, rồi hỏi muốn tính thử cách nào. */
export function tipsReply(ctx: FinanceContext): { reply: string; amounts: number[] } {
  const top = ctx.categories.filter((c) => !isFixedCost(c.key) && c.spent > 0).sort((a, b) => b.spent - a.spent)[0];
  if (!top) return { reply: 'Bạn thử mỗi tuần chọn 1 ngày không chi gì, và tự nấu vài bữa thay vì gọi đồ. Ghi vài khoản chi trước rồi mình gợi ý sát hơn nhé.', amounts: [] };
  const cut = Math.round((top.spent * 0.2) / 1000) * 1000;
  return {
    reply: `Hai cách dễ làm: bớt 20% ở ${top.label} (tháng này đã chi ${formatVND(top.spent)}, bớt 20% là để dành thêm ${formatVND(cut)}), hoặc mỗi tuần chọn 1 ngày không chi gì. Bạn muốn mình tính thử cách nào?`,
    amounts: [top.spent, cut],
  };
}

/** Cách xưng hô người dùng đã dùng ở lượt trước trong phiên ("Chú muốn biết…" rồi "hạn mức là gì vậy cháu"). */
export function addressFromHistory(history: { role: string; content: string }[]): 'chú' | 'cô' | 'bác' | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    if (m.role !== 'user') continue;
    const a = addressOf(m.content);
    if (a) return a;
  }
  return null;
}

// ───────── "Tại sao lại vậy" ─────────

const WHY = /^(ua |the |vay )?(tai sao|vi sao|sao)( lai)?( the| vay| the nhi| nhi| a| ha| ta)*$|^(la sao|sao ky vay|sao ky the)( vay| a| ha)*$/;

export function isWhy(message: string): boolean {
  return WHY.test(normalizeVN(message).replace(/[!?.,…]+$/g, '').trim());
}

/**
 * Hỏi "tại sao" trống không (AG-049): dựa vào câu trả lời trước. Câu trước nhắc một danh mục thì giải thích bằng số của
 * danh mục đó; không thì hỏi lại đang thắc mắc con số nào.
 */
export function whyReply(ctx: FinanceContext, lastAssistant: string | null): { reply: string; amounts: number[] } {
  const said = lastAssistant ? normalizeVN(lastAssistant) : '';
  const c = said ? ctx.categories.find((x) => x.limit !== null && said.includes(normalizeVN(x.label))) : undefined;
  if (c && c.limit !== null) {
    const rem = c.remaining ?? 0;
    return rem < 0
      ? {
          reply: `${c.label} vượt vì tháng này bạn đã chi ${formatVND(c.spent)}, trong khi ngân sách là ${formatVND(c.limit)}, nên lố ${formatVND(-rem)}. Bạn muốn xem các khoản ${c.label} tuần này không? Hỏi "${c.label.toLowerCase()} tuần này chi bao nhiêu" nhé.`,
          amounts: [c.spent, c.limit, -rem],
        }
      : {
          reply: `${c.label}: tháng này bạn đã chi ${formatVND(c.spent)} trên ngân sách ${formatVND(c.limit)}, còn ${formatVND(rem)}. Mức mỗi ngày là phần còn lại chia đều cho ${ctx.daysLeft} ngày tới hết tháng. Bạn thắc mắc chỗ nào thì nói mình nhé.`,
          amounts: [c.spent, c.limit, rem],
        };
  }
  return { reply: 'Bạn muốn mình giải thích điều gì: con số nào, hay lời gợi ý nào? Bạn nói rõ, ví dụ "vì sao ăn uống vượt", mình giải thích ngay.', amounts: [] };
}

// ───────── "Muốn tiết kiệm 1 triệu tháng này" ─────────

const SAVE = /\b(tiet kiem|de danh|danh ra|de ra|du ra|gom)\b/;

/** Số tiền và số tháng của mục tiêu để dành; `current` = trong kỳ này (cắt từ phần còn lại), không thì từ kỳ sau. */
export function savingsAsk(message: string): { amount: number; months: number; current: boolean } | null {
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  if (!SAVE.test(n) || /\b(neu|gia su|la gi)\b/.test(n)) return null;
  const amount = parseMoney(message.replace(/\d+\s*(tháng|thang)/giu, ' '));
  if (!amount || amount < 50_000) return null;
  const m = /\b(\d{1,2}) thang\b/.exec(n);
  const months = m ? Math.min(24, Math.max(1, Number(m[1]))) : 1;
  return { amount, months, current: months === 1 && !/\b(thang sau|thang toi|ky sau)\b/.test(n) };
}
