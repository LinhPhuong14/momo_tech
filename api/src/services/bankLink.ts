import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { BankInfo, LinkedBank } from '@app/shared';
import type { BankLinkRow } from '../data/types';
import { normalizeVN } from '../lib/text';
import { todayVN } from '../lib/time';

/**
 * Liên kết ngân hàng MÔ PHỎNG: không gọi ngân hàng nào. Luồng giống thật (chọn ngân hàng → số tài khoản + tên chủ
 * tài khoản → OTP → đã liên kết) để thử trải nghiệm; số dư do máy chủ sinh ra theo tài khoản và ngày.
 * - Không lưu số tài khoản đầy đủ: chỉ 4 số cuối. Tên chủ tài khoản chỉ dùng để so với tên tài khoản MoMo rồi bỏ.
 * - Phiên chờ OTP là token ký HMAC (không cần lưu, chạy được trên serverless), hết hạn sau PENDING_TTL_SEC.
 * Khi có cổng liên kết thật, thay các hàm ở đây, contract giữ nguyên.
 */

export const MAX_LINKS = 5;
export const PENDING_TTL_SEC = 300;

export const BANKS: BankInfo[] = [
  { code: 'VCB', name: 'Ngân hàng TMCP Ngoại thương Việt Nam', shortName: 'Vietcombank' },
  { code: 'CTG', name: 'Ngân hàng TMCP Công Thương Việt Nam', shortName: 'VietinBank' },
  { code: 'BIDV', name: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam', shortName: 'BIDV' },
  { code: 'VBA', name: 'Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam', shortName: 'Agribank' },
  { code: 'TCB', name: 'Ngân hàng TMCP Kỹ thương Việt Nam', shortName: 'Techcombank' },
  { code: 'MB', name: 'Ngân hàng TMCP Quân đội', shortName: 'MB Bank' },
  { code: 'ACB', name: 'Ngân hàng TMCP Á Châu', shortName: 'ACB' },
  { code: 'VPB', name: 'Ngân hàng TMCP Việt Nam Thịnh Vượng', shortName: 'VPBank' },
  { code: 'TPB', name: 'Ngân hàng TMCP Tiên Phong', shortName: 'TPBank' },
  { code: 'STB', name: 'Ngân hàng TMCP Sài Gòn Thương Tín', shortName: 'Sacombank' },
];

export const bankOf = (code: string) => BANKS.find((b) => b.code === code) ?? null;

function h32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Số dư mô phỏng: mức nền 2–60 triệu theo (người dùng, ngân hàng, 4 số cuối), dao động ±8% theo ngày, làm tròn 1.000đ.
 * Cùng ngày luôn ra cùng số; "Cập nhật" sang ngày khác mới đổi.
 */
export function simulatedBalance(userId: string, bankCode: string, last4: string, day: string): number {
  const base = 2_000_000 + (h32(`${userId}|${bankCode}|${last4}`) % 58_000) * 1000;
  const drift = ((h32(`${bankCode}|${last4}|${day}`) % 1601) - 800) / 10_000; // −8%..+8%
  return Math.round((base * (1 + drift)) / 1000) * 1000;
}

export function toLinked(row: BankLinkRow, day: string = todayVN()): LinkedBank {
  const bank = bankOf(row.bankCode);
  return {
    id: row.id,
    bankCode: row.bankCode,
    bankName: bank?.name ?? row.bankCode,
    shortName: bank?.shortName ?? row.bankCode,
    accountMask: `•••• ${row.last4}`,
    balance: simulatedBalance(row.userId, row.bankCode, row.last4, day),
    updatedAt: new Date().toISOString(),
    linkedAt: row.linkedAt,
    simulated: true,
  };
}

/** Tên chủ tài khoản ngân hàng (thường viết hoa, không dấu) phải trùng tên tài khoản MoMo. */
/**
 * Tên chủ tài khoản khớp tên trong app: bỏ dấu, không phân biệt hoa thường; tên ngắn hơn được phép là dãy con theo thứ tự
 * của tên dài hơn, miễn có ít nhất 2 từ ("Minh Anh" khớp "NGUYEN MINH ANH"; QC vòng 5, R5-112). Một từ đơn ("Anh") phải
 * trùng hẳn để không khớp nhầm tài khoản người khác.
 */
export function holderMatches(holder: string, accountName: string): boolean {
  const a = normalizeVN(holder).replace(/\s+/g, ' ').trim();
  const b = normalizeVN(accountName).replace(/\s+/g, ' ').trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.split(' ').length <= b.split(' ').length ? [a.split(' '), b.split(' ')] : [b.split(' '), a.split(' ')];
  if (short.length < 2) return false;
  let i = 0;
  for (const w of long) if (w === short[i]) i++;
  return i === short.length;
}

interface Pending {
  u: string;
  b: string;
  l: string;
  e: number; // hết hạn, giây epoch
  n: string;
}

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const sign = (secret: string, body: string) => createHmac('sha256', secret).update(`bank-link|${body}`).digest('base64url');

function otpOf(secret: string, body: string): string {
  const n = createHmac('sha256', secret).update(`bank-otp|${body}`).digest().readUInt32BE(0) % 1_000_000;
  return String(n).padStart(6, '0');
}

export function startPending(secret: string, userId: string, bankCode: string, last4: string, nowSec = Math.floor(Date.now() / 1000)) {
  const p: Pending = { u: userId, b: bankCode, l: last4, e: nowSec + PENDING_TTL_SEC, n: randomBytes(6).toString('hex') };
  const body = b64(JSON.stringify(p));
  // demoOtp chỉ có vì đây là ngân hàng MÔ PHỎNG (không có SMS). Nối ngân hàng thật thì OTP do ngân hàng gửi, bỏ trường này (QC vòng 5, R5-139)
  return { pendingId: `${body}.${sign(secret, body)}`, demoOtp: otpOf(secret, body), expiresInSec: PENDING_TTL_SEC };
}

export type ConfirmResult = { ok: true; bankCode: string; last4: string } | { ok: false; code: 'invalid_pending' | 'expired' | 'wrong_otp' };

export function confirmPending(secret: string, userId: string, pendingId: string, otp: string, nowSec = Math.floor(Date.now() / 1000)): ConfirmResult {
  const [body, sig] = pendingId.split('.');
  if (!body || !sig) return { ok: false, code: 'invalid_pending' };
  const want = Buffer.from(sign(secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, code: 'invalid_pending' };
  let p: Pending;
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString()) as Pending;
  } catch {
    return { ok: false, code: 'invalid_pending' };
  }
  if (p.u !== userId) return { ok: false, code: 'invalid_pending' };
  if (p.e < nowSec) return { ok: false, code: 'expired' };
  const a = Buffer.from(otpOf(secret, body));
  const b = Buffer.from(otp.padEnd(6).slice(0, 6));
  if (!/^\d{6}$/.test(otp) || !timingSafeEqual(a, b)) return { ok: false, code: 'wrong_otp' };
  return { ok: true, bankCode: p.b, last4: p.l };
}
