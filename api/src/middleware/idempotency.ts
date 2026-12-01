import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Repo } from '../data/types';
import { HttpError, userIdOf } from './auth';

const KEY_RE = /^[A-Za-z0-9._:-]{8,100}$/;
/** Lần đầu còn đang chạy: request trùng chờ tối đa ngần này rồi trả 409. */
const WAIT_MS = 5_000;
const POLL_MS = 60;
/** Không có header: các request giống hệt nhau trong cùng khung ngần này được coi là một (bấm đúp, gửi lặp). */
export const AUTO_WINDOW_MS = 10_000;
/** Không có header: lần đầu xong chưa quá ngần này thì request giống hệt nhận lại kết quả cũ (bấm đúp tới chậm). */
export const AUTO_REPLAY_MS = 3_000;

/** JSON có khoá sắp xếp, để cùng nội dung khác thứ tự trường vẫn ra cùng hash. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Chống ghi trùng cho API ghi tiền (QC 30/11, TXN-DOUBLETAP): header `Idempotency-Key`.
 * - Không có header (client khác web, script): tự tạo khoá từ nội dung + khung AUTO_WINDOW_MS. Request giống hệt
 *   gửi cùng lúc hoặc trong AUTO_REPLAY_MS sau lần đầu (bấm đúp, gửi song song) nhận lại kết quả lần đầu, chỉ ghi một
 *   lần (QC 01/12). Muộn hơn thì chạy bình thường (ghi thêm, hoặc route tự hỏi lại như lệnh chuyển trùng). Khoá nằm
 *   trong DB nên đúng cả khi các request rơi vào nhiều instance serverless.
 * - Lần đầu: chiếm khoá nguyên tử rồi mới chạy route; xong thì lưu status + body (lỗi 5xx thì nhả khoá để thử lại).
 * - Trùng khoá, cùng nội dung: trả lại đúng status + body lần đầu (đang chạy thì chờ ngắn, quá hạn trả 409 `in_progress`).
 * - Trùng khoá, khác nội dung: 422 `idempotency_mismatch`.
 * Đặt sau `auth` (khoá tính theo từng người dùng).
 */
export function idempotent(repo: Repo, route: string): RequestHandler {
  return async (req, res, next) => {
    const given = req.header('idempotency-key');
    if (given !== undefined && !KEY_RE.test(given)) throw new HttpError(400, 'bad_idempotency_key', 'Idempotency-Key không hợp lệ (8 đến 100 ký tự chữ, số, . _ : -).');
    const userId = userIdOf(res);
    const requestHash = createHash('sha256').update(`${route}\n${canonical(req.body)}`).digest('hex');
    const key = given ?? `auto.${requestHash.slice(0, 32)}.${Math.floor(Date.now() / AUTO_WINDOW_MS)}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      const claim = await repo.claimIdempotency({ userId, key, route, requestHash });
      if (claim.state === 'claimed') {
        const send = res.json.bind(res);
        res.json = (body: unknown) => {
          const status = res.statusCode;
          const save = status >= 500 ? repo.releaseIdempotency(userId, key) : repo.completeIdempotency(userId, key, status, body);
          // Lưu xong mới gửi, để request trùng đang chờ đọc được kết quả ngay sau đó
          save.then(
            () => send(body),
            () => send(body),
          );
          return res;
        };
        return next();
      }

      let row = claim.row;
      if (given === undefined && row.status !== null && Date.now() - Date.parse(row.createdAt) > AUTO_REPLAY_MS) return next();
      if (row.requestHash !== requestHash || row.route !== route) {
        throw new HttpError(422, 'idempotency_mismatch', 'Idempotency-Key này đã dùng cho một yêu cầu khác. Tạo khoá mới cho yêu cầu mới.');
      }
      const until = Date.now() + WAIT_MS;
      while (row.status === null && Date.now() < until) {
        await sleep(POLL_MS);
        const next = await repo.getIdempotency(userId, key);
        if (!next) break; // lần đầu lỗi máy chủ và đã nhả khoá: thử chiếm lại
        row = next;
      }
      if (row.status !== null) {
        res.setHeader('Idempotent-Replayed', 'true');
        return res.status(row.status).json(row.response);
      }
      if (Date.now() >= until) throw new HttpError(409, 'in_progress', 'Yêu cầu này đang được xử lý, thử lại sau giây lát.');
    }
    throw new HttpError(409, 'in_progress', 'Yêu cầu này đang được xử lý, thử lại sau giây lát.');
  };
}
