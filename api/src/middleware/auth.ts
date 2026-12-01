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

/**
 * Bearer JWT → res.locals.userId.
 * DEMO_MODE: cho thêm header `x-demo-user: demo1|demo2` để test bằng curl.
 */
export function requireAuth(secret: string, demoMode: boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    const demo = req.header('x-demo-user');
    if (demoMode && (demo === 'demo1' || demo === 'demo2')) {
      res.locals.userId = `u_${demo}`;
      return next();
    }
    const h = req.header('authorization') ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) return next(new HttpError(401, 'unauthorized', 'Thiếu token'));
    try {
      const payload = jwt.verify(token, secret) as { sub: string };
      res.locals.userId = payload.sub;
      next();
    } catch {
      next(new HttpError(401, 'unauthorized', 'Token không hợp lệ'));
    }
  };
}

export function userIdOf(res: Response): string {
  return res.locals.userId as string;
}
