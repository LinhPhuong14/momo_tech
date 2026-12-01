/**
 * Chặn dò mật khẩu theo cặp (IP, email) với thời gian chờ tăng dần (QC 30/11, AUTH-BRUTE-AFTER): không khoá cứng
 * theo email, nên kẻ dò từ một IP không khoá được chủ tài khoản đăng nhập từ IP khác.
 * Sau FREE lần sai liên tiếp: chờ BASE giây, mỗi lần sai thêm gấp đôi, tối đa MAX. Đúng mật khẩu thì xoá.
 * Lưu trong bộ nhớ của tiến trình (serverless: mỗi instance một bản); đủ làm chậm dò thử, không thay rate limit theo IP.
 */
const FREE = 5;
const BASE_S = 30;
const MAX_S = 15 * 60;
const IDLE_MS = 60 * 60 * 1000;

interface Entry {
  fails: number;
  until: number;
  seen: number;
}

export class LoginBackoff {
  private m = new Map<string, Entry>();
  constructor(private now: () => number = Date.now) {}

  private key(ip: string, email: string) {
    return `${ip}|${email.toLowerCase()}`;
  }

  /** Số giây còn phải chờ (0 = được thử). */
  retryAfter(ip: string, email: string): number {
    const e = this.m.get(this.key(ip, email));
    if (!e) return 0;
    if (this.now() - e.seen > IDLE_MS) {
      this.m.delete(this.key(ip, email));
      return 0;
    }
    return Math.max(0, Math.ceil((e.until - this.now()) / 1000));
  }

  fail(ip: string, email: string): void {
    const k = this.key(ip, email);
    const e = this.m.get(k) ?? { fails: 0, until: 0, seen: 0 };
    e.fails++;
    e.seen = this.now();
    if (e.fails >= FREE) e.until = this.now() + Math.min(MAX_S, BASE_S * 2 ** (e.fails - FREE)) * 1000;
    this.m.set(k, e);
    if (this.m.size > 50_000) for (const [kk, v] of this.m) if (this.now() - v.seen > IDLE_MS) this.m.delete(kk);
  }

  success(ip: string, email: string): void {
    this.m.delete(this.key(ip, email));
  }
}
