/**
 * Chuỗi VietQR (chuẩn EMVCo của NAPAS) cho chuyển khoản tới một tài khoản ngân hàng, có sẵn số tiền và nội dung.
 * App ngân hàng nào hỗ trợ VietQR cũng quét được. Chỉ dựng chuỗi; vẽ mã QR ở web.
 *
 * Cấu trúc: ID (2 số) + độ dài (2 số) + giá trị, lồng nhau ở trường 38 và 62, cuối cùng là CRC16-CCITT (trường 63).
 */

/** Mã BIN NAPAS của các ngân hàng trong danh sách liên kết. */
export const BANK_BIN: Record<string, string> = {
  VCB: '970436',
  CTG: '970415',
  BIDV: '970418',
  VBA: '970405',
  TCB: '970407',
  MB: '970422',
  ACB: '970416',
  VPB: '970432',
  TPB: '970423',
  STB: '970403',
};

const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`;

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), 4 ký tự hex in hoa. */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Nội dung chuyển khoản an toàn cho mọi ngân hàng: không dấu, chữ hoa, chữ số và khoảng trắng, tối đa 25 ký tự. */
export function transferMemo(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 25);
}

/**
 * Một quy tắc số tài khoản cho cả app (chuyển tiền, liên kết ngân hàng, chia tiền, mã QR): 8 đến 18 chữ số,
 * bỏ dấu cách, dấu chấm, gạch ngang trước khi kiểm (Linh duyệt 02/12, QC bắt bẻ 01/12 NT-022).
 */
export const ACCOUNT_MIN = 8;
export const ACCOUNT_MAX = 18;
export const ACCOUNT_RE = /^\d{8,18}$/;
export const ACCOUNT_RULE = 'Số tài khoản gồm 8 đến 18 chữ số.';
export const cleanAccount = (s: string): string => s.replace(/[\s.\-]/g, '');

export interface VietQrInput {
  bankCode: string;
  account: string;
  amount?: number;
  memo?: string;
}

/** null nếu ngân hàng chưa có BIN hoặc số tài khoản không hợp lệ. */
export function vietQrPayload(i: VietQrInput): string | null {
  const bin = BANK_BIN[i.bankCode];
  if (!bin || !ACCOUNT_RE.test(i.account)) return null;
  const beneficiary = tlv('00', bin) + tlv('01', i.account);
  const merchant = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');
  const memo = i.memo ? transferMemo(i.memo) : '';
  let s =
    tlv('00', '01') +
    tlv('01', i.amount ? '12' : '11') +
    tlv('38', merchant) +
    tlv('53', '704') +
    (i.amount ? tlv('54', String(Math.round(i.amount))) : '') +
    tlv('58', 'VN') +
    (memo ? tlv('62', tlv('08', memo)) : '');
  s += '6304';
  return s + crc16(s);
}
