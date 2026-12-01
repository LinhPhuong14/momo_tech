import type { ZodError } from 'zod';

type Issue = ZodError['issues'][number];

const MONEY_FIELDS = /(^|\.)(amount|limit|daily_goal|total|budget|max_budget|price|income)$/;
const vnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')}đ`;

/** Câu zod mặc định (tiếng Anh, có tên kiểu dữ liệu): cần đổi. Câu tự viết trong schema (tiếng Việt) thì giữ nguyên. */
const isDefault = (m: string) => /^(Invalid|Too (small|big)|Expected|Required|Unrecognized)/.test(m);

/**
 * Lỗi kiểm tra đầu vào → câu tiếng Việt cho người dùng (QC 01/12, CPY-123…156): không kèm tên trường kỹ thuật
 * ("amount: …"), không lộ regex hay tên kiểu dữ liệu.
 */
export function friendlyIssue(i: Issue): string {
  if (!isDefault(i.message)) return i.message;
  const path = i.path.join('.');
  const money = MONEY_FIELDS.test(path);
  const x = i as Issue & { origin?: string; minimum?: number | bigint; maximum?: number | bigint; inclusive?: boolean; expected?: string; format?: string; pattern?: unknown };
  switch (i.code) {
    case 'too_small': {
      const min = Number(x.minimum);
      if (x.origin === 'number') {
        if (money) return min <= 0 || (min === 1 && x.inclusive) ? 'Số tiền phải lớn hơn 0.' : `Số tiền tối thiểu là ${vnd(min)}.`;
        return x.inclusive ? `Giá trị tối thiểu là ${min}.` : `Giá trị phải lớn hơn ${min}.`;
      }
      if (x.origin === 'array' || x.origin === 'set') return 'Thêm ít nhất một mục giúp mình nhé.';
      return min <= 1 ? 'Bạn nhập nội dung giúp mình nhé.' : `Nội dung cần ít nhất ${min} ký tự.`;
    }
    case 'too_big': {
      const max = Number(x.maximum);
      if (x.origin === 'number') return money ? (max === 1_000_000_000 ? 'Mỗi khoản tối đa 1 tỷ đồng.' : `Số tiền tối đa là ${vnd(max)}.`) : `Giá trị tối đa là ${max}.`;
      if (x.origin === 'array' || x.origin === 'set') return `Tối đa ${max} mục thôi nhé.`;
      return `Nội dung dài quá, bạn rút gọn dưới ${max} ký tự nhé.`;
    }
    case 'invalid_type':
      if (/received undefined/.test(i.message)) return 'Còn thiếu thông tin, bạn điền đủ giúp mình nhé.';
      if (x.expected === 'int') return money ? 'Số tiền phải là số nguyên, không có phần lẻ.' : 'Cần nhập số nguyên.';
      if (x.expected === 'number') return money ? 'Số tiền chỉ gồm chữ số, ví dụ 45000.' : 'Cần nhập một con số.';
      return 'Dữ liệu chưa đúng dạng, bạn kiểm tra lại nhé.';
    case 'invalid_format':
      if (/(^|\.)month$/.test(path) || String(x.pattern ?? '').includes('\\d{4}-\\d{2}')) return 'Tháng chưa đúng, dùng dạng năm-tháng như 2026-12.';
      if (x.format === 'email') return 'Email không hợp lệ.';
      if (x.format === 'date') return 'Ngày chưa đúng, dùng dạng 2026-12-01.';
      return 'Lựa chọn chưa đúng. Hãy chọn một mục trong danh sách.';
    case 'invalid_value':
    case 'invalid_union':
      return 'Lựa chọn chưa đúng. Hãy chọn một mục trong danh sách.';
    case 'unrecognized_keys':
      return 'Có thông tin không cần thiết trong yêu cầu.';
    default:
      return 'Dữ liệu chưa đúng, bạn kiểm tra lại nhé.';
  }
}

/** Câu gộp cho cả lỗi: mỗi ý một lần, nối bằng dấu cách. */
export function friendlyMessage(err: ZodError): string {
  const seen = new Set<string>();
  for (const i of err.issues) seen.add(friendlyIssue(i).replace(/([^.!?])$/, '$1.'));
  return [...seen].join(' ');
}
