import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Lỗi theo từng ô nhập (web hiện ngay dưới ô), như lỗi zod. */
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export function signToken(userId: string, secret: string): string {
  return jwt.sign({ sub: userId }, secret, { expiresIn: '7d' });
}

/** Token cũ của bản thử được dùng lại trong RESUME_MAX_DAYS ngày kể từ lúc cấp, kể cả khi đã quá hạn 7 ngày. */
export const RESUME_MAX_DAYS = 30;

/** sub của một token do máy chủ này ký, bỏ qua hạn dùng nhưng không quá RESUME_MAX_DAYS; sai chữ ký hay quá cũ thì null. */
export function resumableSubject(token: string, secret: string, now = Date.now()): string | null {
  try {
    const p = jwt.verify(token, secret, { ignoreExpiration: true }) as { sub?: unknown; iat?: unknown };
    if (typeof p.sub !== 'string' || typeof p.iat !== 'number') return null;
    return now - p.iat * 1000 <= RESUME_MAX_DAYS * 86_400_000 ? p.sub : null;
  } catch {
    return null;
  }
}

/**
 * Người dùng còn tồn tại không: JWT không thu hồi được, nên token của tài khoản đã xoá vẫn hợp lệ về chữ ký
 * (QC 01/12 S15: /dashboard trả 200 rỗng, POST /transactions trả 500). Kiểm một lần rồi nhớ CONFIRM_TTL_MS cho mỗi
 * instance để không thêm một lượt đi về DB cho mọi request; xoá tài khoản thì gỡ khỏi bộ nhớ ngay (`forgetUser`).
 */
const CONFIRM_TTL_MS = 60_000;
const confirmed = new Map<string, number>();

export function forgetUser(userId: string): void {
  confirmed.delete(userId);
}

/**
 * Bearer JWT → res.locals.userId.
 * DEMO_MODE: cho thêm header `x-demo-user: demo1|demo2` để test bằng curl.
 * `userExists` có thì token của người dùng không còn tồn tại trả 401 như token sai.
 */
export function requireAuth(secret: string, demoMode: boolean, userExists?: (id: string) => Promise<boolean>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const demo = req.header('x-demo-user');
    if (demoMode && (demo === 'demo1' || demo === 'demo2')) {
      res.locals.userId = `u_${demo}`;
      return next();
    }
    const h = req.header('authorization') ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) return next(new HttpError(401, 'unauthorized', 'Thiếu token'));
    let sub: string;
    try {
      sub = (jwt.verify(token, secret) as { sub: string }).sub;
    } catch {
      return next(new HttpError(401, 'unauthorized', 'Token không hợp lệ'));
    }
    if (userExists && (confirmed.get(sub) ?? 0) < Date.now()) {
      try {
        if (!(await userExists(sub))) return next(new HttpError(401, 'unauthorized', 'Tài khoản không còn tồn tại, vui lòng đăng nhập lại'));
      } catch (e) {
        return next(e);
      }
      confirmed.set(sub, Date.now() + CONFIRM_TTL_MS);
    }
    res.locals.userId = sub;
    next();
  };
}

export function userIdOf(res: Response): string {
  return res.locals.userId as string;
}
