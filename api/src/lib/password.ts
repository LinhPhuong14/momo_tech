import { timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';

/**
 * Băm mật khẩu bằng bcrypt (spec 2.3: JWT + bcrypt). Dùng bcryptjs: cùng thuật toán, hash chuẩn `$2b$`,
 * không cần build native module trên Render/Docker; đổi sang gói `bcrypt` native chỉ cần đổi import.
 */
const ROUNDS = 10;

/** bcrypt chỉ dùng 72 byte đầu; route chặn mật khẩu dài hơn để không âm thầm cắt bớt. */
export const MAX_PASSWORD_BYTES = 72;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, ROUNDS);
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!/^\$2[aby]\$\d{2}\$/.test(stored)) return false;
  try {
    return await bcrypt.compare(password, stored);
  } catch {
    return false;
  }
}

/** So sánh chuỗi không lộ thời gian (dùng cho mật khẩu demo cố định). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
