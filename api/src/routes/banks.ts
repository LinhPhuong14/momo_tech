import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { ACCOUNT_RE, ACCOUNT_RULE, cleanAccount, type BankLinkStartResponse, type BanksResponse, type LinkedBank } from '@app/shared';
import type { Repo } from '../data/types';
import { HttpError, userIdOf } from '../middleware/auth';
import { BANKS, bankOf, confirmPending, holderMatches, MAX_LINKS, startPending, toLinked } from '../services/bankLink';

const MAX_OTP_FAILS = 5;

/** Liên kết ngân hàng mô phỏng (services/bankLink.ts). Mọi số dư đều là số mô phỏng. */
export function banksRouter(repo: Repo, auth: RequestHandler, secret: string): Router {
  const r = Router();
  const limiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' || process.env.VITEST === 'true',
    message: { error: { code: 'rate_limited', message: 'Thử liên kết hơi nhiều lần, đợi vài phút nhé.' } },
  });

  // Bắt đầu liên kết: thêm giới hạn theo người dùng (QC vòng 5, R5-169), bộ trên tính theo IP
  const startLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (_req, res) => `u:${userIdOf(res)}`,
    skip: () => (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') && process.env.BANK_START_LIMIT !== 'on',
    message: { error: { code: 'rate_limited', message: 'Bạn bắt đầu liên kết nhiều lần quá, đợi 10 phút rồi thử lại nhé.' } },
  });

  async function listOf(userId: string): Promise<BanksResponse> {
    const linked = (await repo.listBankLinks(userId)).map((row) => toLinked(row));
    return { banks: BANKS, linked, total: linked.reduce((s, b) => s + b.balance, 0), maxLinks: MAX_LINKS };
  }

  r.get('/banks', auth, async (_req, res) => {
    res.json(await listOf(userIdOf(res)));
  });

  r.post('/banks/link/start', auth, limiter, startLimiter, async (req, res) => {
    const userId = userIdOf(res);
    const b = z
      .object({
        bankCode: z.string().max(16),
        accountNumber: z.preprocess((v) => (typeof v === 'string' ? cleanAccount(v) : v), z.string().regex(ACCOUNT_RE, ACCOUNT_RULE)),
        holderName: z.string().trim().min(1, 'Nhập tên chủ tài khoản.').max(100),
      })
      .parse(req.body);
    if (!bankOf(b.bankCode)) throw new HttpError(400, 'unknown_bank', 'Ngân hàng chưa hỗ trợ.');
    const [user, links] = await Promise.all([repo.getUser(userId), repo.listBankLinks(userId)]);
    if (!user) throw new HttpError(404, 'not_found', 'Không tìm thấy tài khoản');
    if (links.length >= MAX_LINKS) throw new HttpError(409, 'too_many_links', `Chỉ liên kết được tối đa ${MAX_LINKS} tài khoản.`);
    const last4 = b.accountNumber.slice(-4);
    if (links.some((l) => l.bankCode === b.bankCode && l.last4 === last4)) throw new HttpError(409, 'already_linked', 'Tài khoản này đã được liên kết.');
    if (!holderMatches(b.holderName, user.name)) {
      throw new HttpError(400, 'name_mismatch', 'Tên chủ tài khoản phải giống tên bạn dùng trong Ví. Bạn có thể đổi tên ở Cài đặt, mục Tài khoản.');
    }
    const body: BankLinkStartResponse = startPending(secret, userId, b.bankCode, last4);
    res.json(body);
  });

  // Sai OTP 5 lần thì huỷ phiên liên kết đó (QC 30/11, BANK2-OTP-BRUTE). Đếm theo chữ ký của pendingId; phiên hết hạn sau
  // vài phút nên giữ trong bộ nhớ 30 phút là đủ.
  const otpFails = new Map<string, { n: number; at: number }>();
  r.post('/banks/link/confirm', auth, limiter, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ pendingId: z.string().max(600), otp: z.string().trim().max(10) }).parse(req.body);
    const now = Date.now();
    for (const [k, v] of otpFails) if (now - v.at > 30 * 60_000) otpFails.delete(k);
    const fk = `${userId}|${b.pendingId.split('.')[1] ?? b.pendingId}`;
    if ((otpFails.get(fk)?.n ?? 0) >= MAX_OTP_FAILS) {
      throw new HttpError(429, 'otp_locked', `Bạn đã nhập sai mã xác nhận ${MAX_OTP_FAILS} lần nên lượt liên kết này đã bị huỷ. Bạn bấm liên kết lại để nhận mã mới.`);
    }
    const out = confirmPending(secret, userId, b.pendingId, b.otp);
    if (!out.ok && out.code === 'wrong_otp') {
      const n = (otpFails.get(fk)?.n ?? 0) + 1;
      otpFails.set(fk, { n, at: now });
      if (n >= MAX_OTP_FAILS) {
        throw new HttpError(429, 'otp_locked', `Bạn đã nhập sai mã xác nhận ${MAX_OTP_FAILS} lần nên lượt liên kết này đã bị huỷ. Bạn bấm liên kết lại để nhận mã mới.`);
      }
      throw new HttpError(400, 'wrong_otp', `Mã xác nhận chưa đúng. Còn ${MAX_OTP_FAILS - n} lần thử.`);
    }
    if (!out.ok) {
      const msg = { invalid_pending: 'Lượt liên kết này không còn dùng được. Bạn bấm liên kết lại từ đầu nhé.', expired: 'Mã xác nhận đã hết hạn, bạn làm lại từ đầu nhé.', wrong_otp: 'Mã xác nhận chưa đúng.' }[out.code];
      throw new HttpError(400, out.code, msg);
    }
    const links = await repo.listBankLinks(userId);
    if (links.some((l) => l.bankCode === out.bankCode && l.last4 === out.last4)) throw new HttpError(409, 'already_linked', 'Tài khoản này đã được liên kết.');
    if (links.length >= MAX_LINKS) throw new HttpError(409, 'too_many_links', `Chỉ liên kết được tối đa ${MAX_LINKS} tài khoản.`);
    const row = await repo.addBankLink({ userId, bankCode: out.bankCode, last4: out.last4 });
    const linked: LinkedBank = toLinked(row);
    res.status(201).json(linked);
  });

  r.delete('/banks/:id', auth, async (req, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success || !(await repo.deleteBankLink(userIdOf(res), id.data))) throw new HttpError(404, 'not_found', 'Không tìm thấy liên kết');
    res.status(204).end();
  });

  return r;
}
