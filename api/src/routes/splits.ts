import { randomInt } from 'node:crypto';
import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  ACCOUNT_RE,
  cleanAccount,
  formatVND,
  transferMemo,
  vietQrPayload,
  type SplitIncomingResponse,
  type SplitMatchResult,
  type SplitMemberStatus,
  type SplitDraft,
  type SplitParseResponse,
  type SplitPeopleResponse,
  type SplitReminder,
  type SplitReminderResponse,
  type SplitsResponse,
  type SplitView,
} from '@app/shared';
import type { Config } from '../config';
import type { Repo, SplitMemberRow, SplitRow } from '../data/types';
import type { LlmGateway } from '../llm/gateway';
import { shortDate, todayVN } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { bankOf } from '../services/bankLink';
import { MAX_RECEIPT_BYTES, RECEIPT_IMAGE } from '../services/capture';
import { matchIncoming, type OpenDebt } from '../services/splitMatch';
import { parseOrderText } from '../services/splitParse';
import { draftForTransaction, splitPeople } from '../services/splitPeople';
import { writeReminder } from '../llm/remind';

/**
 * Chia tiền nhóm (/api/splits*). Tạo từ một khoản đã trả cho cả nhóm; mỗi người có VietQR trả lại đúng số với nội dung
 * "<mã> <tên>"; tiền về (POST /splits/incoming, hoặc luồng nhận tiền ở /transfers) được đối chiếu để tự đánh dấu.
 * Người chưa trả được gom thành lời nhắc cho chủ khoản (tính khi đọc, không cần cron).
 */
const Money = z.number().int().positive().max(500_000_000);
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PAID_TOLERANCE = 1000;
const OVERDUE_DAYS = 1;

const newCode = () => 'C' + Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
const firstName = (name: string) => transferMemo(name).split(' ').filter(Boolean).pop() ?? '';
const memoOf = (code: string, name: string) => transferMemo(`${code} ${firstName(name)}`);
const statusOf = (m: SplitMemberRow): SplitMemberStatus => (m.paid >= m.amount - PAID_TOLERANCE + 1 ? 'paid' : m.paid > 0 ? 'partial' : 'unpaid');
/** Số ngày từ `from` tới `to` (YYYY-MM-DD), âm khi `to` trước `from`. */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const MAX_DUE_DAYS = 60;
const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));

function assertDue(due: string): void {
  const days = daysBetween(todayVN(), due);
  if (days < 0 || days > MAX_DUE_DAYS) throw new HttpError(400, 'invalid_due_date', `Hạn trả từ hôm nay tới ${MAX_DUE_DAYS} ngày tới.`);
}

/** Người đã đánh dấu có/không dùng MoMo ở lần chia gần nhất (danh sách mới nhất trước). */
function externalByName(all: { members: SplitMemberRow[] }[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const { members } of all) for (const m of members) {
    const k = m.name.toLocaleLowerCase('vi').replace(/\s+/g, ' ');
    if (m.external !== null && !out.has(k)) out.set(k, m.external);
  }
  return out;
}

export function splitView(split: SplitRow, members: SplitMemberRow[]): SplitView {
  const bank = bankOf(split.payeeBank);
  const membersView = members.map((m) => {
    const memo = memoOf(split.code, m.name);
    const owed = Math.max(0, m.amount - m.paid);
    return {
      id: m.id,
      name: m.name,
      amount: m.amount,
      items: m.items,
      paid: m.paid,
      status: statusOf(m),
      paidAt: m.paidAt,
      note: m.note,
      memo,
      qr: owed > 0 ? vietQrPayload({ bankCode: split.payeeBank, account: split.payeeAccount, amount: owed, memo }) : null,
      external: m.external === true,
    };
  });
  const sum = members.reduce((s, m) => s + m.amount, 0);
  const collected = members.reduce((s, m) => s + Math.min(m.paid, m.amount), 0);
  return {
    id: split.id,
    code: split.code,
    title: split.title,
    total: split.total,
    ownShare: Math.max(0, split.total - sum),
    payee: { bankCode: split.payeeBank, bankShort: bank?.shortName ?? split.payeeBank, accountMask: `•••• ${split.payeeAccount.slice(-4)}`, name: split.payeeName },
    createdAt: split.createdAt,
    due_date: split.dueDate,
    due_in_days: split.dueDate ? daysBetween(todayVN(), split.dueDate) : null,
    members: membersView,
    collected,
    outstanding: Math.max(0, sum - collected),
  };
}

export async function openDebts(repo: Repo, userId: string): Promise<OpenDebt[]> {
  const all = await repo.listSplits(userId);
  return all.flatMap(({ split, members }) =>
    members
      .filter((m) => statusOf(m) !== 'paid')
      .map((m) => ({ splitId: split.id, splitCode: split.code, splitTitle: split.title, memberId: m.id, name: m.name, owed: m.amount - m.paid })),
  );
}

/** Đối chiếu một khoản tiền về; tự đánh dấu khi chắc chắn. */
export async function applyIncoming(repo: Repo, userId: string, inc: { senderName: string; amount: number; memo: string }): Promise<SplitMatchResult> {
  const debts = await openDebts(repo, userId);
  const out = matchIncoming(debts, inc);
  const d = out.debt;
  let status: SplitMemberStatus | null = null;
  if (d && out.decision === 'auto') {
    const got = await repo.getSplit(userId, d.splitId);
    const m = got?.members.find((x) => x.id === d.memberId);
    if (m) {
      const paid = m.paid + inc.amount;
      const done = paid >= m.amount - PAID_TOLERANCE + 1;
      await repo.updateSplitMember(userId, d.splitId, d.memberId, {
        paid,
        paidAt: done ? new Date().toISOString() : m.paidAt,
        note: `${transferMemo(inc.senderName)} chuyển ${formatVND(inc.amount)}. ${out.reasons.join(' ')}`.slice(0, 300),
      });
      status = statusOf({ ...m, paid });
    }
  }
  return {
    decision: out.decision,
    splitId: d?.splitId ?? null,
    memberId: d?.memberId ?? null,
    memberName: d?.name ?? null,
    splitTitle: d?.splitTitle ?? null,
    owedBefore: d?.owed ?? null,
    status,
    reasons: out.reasons,
  };
}

function remindersOf(splits: { split: SplitRow; members: SplitMemberRow[] }[]): SplitReminder[] {
  const today = todayVN();
  const out = splits.flatMap(({ split, members }) => {
    const bank = bankOf(split.payeeBank);
    const dueIn = split.dueDate ? daysBetween(today, split.dueDate) : null;
    return members
      .filter((m) => statusOf(m) !== 'paid')
      .map((m) => {
        const owed = m.amount - m.paid;
        const days = daysSince(split.createdAt);
        const when = dueIn === null ? '' : dueIn > 0 ? ` Hạn trả ${shortDate(split.dueDate!)} nhé.` : dueIn === 0 ? ' Hôm nay là hạn trả rồi nhé.' : ` Đã quá hạn ${shortDate(split.dueDate!)} được ${-dueIn} ngày rồi.`;
        return {
          splitId: split.id,
          title: split.title,
          memberId: m.id,
          name: m.name,
          owed,
          days,
          overdue: dueIn === null ? days >= OVERDUE_DAYS : dueIn < 0,
          due_date: split.dueDate,
          due_soon: dueIn !== null && dueIn >= 0 && dueIn <= 1,
          channel: m.external ? ('message' as const) : ('momo' as const),
          message: `${m.name} ơi, phần ${m.items ? `${m.items} ` : ''}trong "${split.title}" của bạn còn ${formatVND(owed)}. Chuyển giúp mình vào ${bank?.shortName ?? split.payeeBank} ${split.payeeAccount} (${split.payeeName}), nội dung "${memoOf(split.code, m.name)}" hoặc quét mã QR mình gửi nhé.${when} Cảm ơn!`,
        };
      });
  });
  // Quá hạn trước, rồi sắp tới hạn
  return out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || Number(b.due_soon) - Number(a.due_soon));
}

export interface SplitsDeps {
  repo: Repo;
  llm: LlmGateway;
  cfg: Config;
}

export function splitsRouter(d: SplitsDeps, auth: RequestHandler): Router {
  const r = Router();

  r.post('/splits/parse', auth, (req, res) => {
    const b = z.object({ text: z.string().trim().min(1, 'Dán tin nhắn chốt đơn vào nhé.').max(4000) }).parse(req.body);
    const body: SplitParseResponse = parseOrderText(b.text);
    res.json(body);
  });

  // Ảnh chụp tin nhắn chốt đơn: cần model đọc ảnh (cùng công tắc RECEIPT_VISION với đọc hoá đơn).
  r.post('/splits/parse-image', auth, express.json({ limit: '6mb' }), async (req, res) => {
    if (!d.cfg.RECEIPT_VISION || d.llm.providerName === 'mock') {
      throw new HttpError(501, 'vision_disabled', 'Máy chủ chưa bật đọc ảnh. Bạn copy tin nhắn chốt đơn rồi dán vào nhé.');
    }
    const b = z.object({ image: z.string().max(Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 64) }).parse(req.body);
    if (!RECEIPT_IMAGE.test(b.image)) throw new HttpError(400, 'invalid_image', 'Ảnh phải là JPG, PNG hoặc WebP, tối đa 4MB');
    const Out = z.object({
      members: z.array(z.object({ name: z.string().min(1).max(40), amount: z.number().int().positive(), items: z.string().max(160).optional() })).max(40),
      fee: z.number().int().min(0).optional(),
      discount: z.number().int().min(0).optional(),
      total: z.number().int().positive().nullable().optional(),
    });
    let parsed: z.infer<typeof Out>;
    try {
      const { data } = await d.llm.completeJson({
        tag: 'split-image',
        tier: 'smart',
        system:
          'Ảnh là tin nhắn chốt đơn trong nhóm chat (ai đặt món gì, giá bao nhiêu). Trả JSON {"members":[{"name":"tên như trong tin nhắn","amount":số tiền VND nguyên,"items":"món"}],"fee":phí ship chung VND hoặc 0,"discount":giảm giá chung VND hoặc 0,"total":tổng nếu có hoặc null}. "45k" = 45000, "1tr2" = 1200000. Cùng một người thì cộng lại. Không bịa người hay số không có trong ảnh.',
        messages: [{ role: 'user', content: 'Đọc tin nhắn chốt đơn này.', images: [b.image] }],
        maxTokens: 900,
        temperature: 0,
        mock: () => '{"members":[]}',
      });
      parsed = Out.parse(data);
    } catch {
      throw new HttpError(502, 'vision_failed', 'Chưa đọc được ảnh, thử chụp rõ hơn hoặc copy tin nhắn để dán nhé.');
    }
    const fee = parsed.fee ?? 0;
    const discount = parsed.discount ?? 0;
    const members = parsed.members.map((m) => ({ name: m.name, amount: Math.round(m.amount / 1000) * 1000, items: m.items }));
    if (members.length && (fee || discount)) {
      const net = fee - discount;
      const each = Math.trunc(net / members.length / 1000) * 1000;
      members.forEach((m, i) => (m.amount += each + (i === 0 ? net - each * members.length : 0)));
    }
    const body: SplitParseResponse = {
      members,
      sharedFee: fee,
      sharedDiscount: discount,
      statedTotal: parsed.total ?? null,
      warnings: members.length ? ['Đọc từ ảnh: bạn kiểm tra lại tên và số tiền trước khi tạo nhé.'] : ['Không thấy ai đặt món trong ảnh.'],
      source: 'image',
    };
    res.json(body);
  });

  r.post('/splits', auth, idempotent(d.repo, 'splits'), async (req, res) => {
    const userId = userIdOf(res);
    const b = z
      .object({
        title: z.string().trim().min(1, 'Đặt tên cho khoản chia.').max(80),
        total: Money,
        payee: z.object({
          bankCode: z.string().max(16),
          account: z.preprocess((v) => (typeof v === 'string' ? cleanAccount(v) : v), z.string().regex(ACCOUNT_RE, 'Số tài khoản nhận gồm 8 đến 18 chữ số.')),
          name: z.string().trim().min(1).max(60),
        }),
        members: z
          .array(z.object({ name: z.string().trim().min(1).max(40), amount: Money, items: z.string().trim().max(160).optional(), external: z.boolean().optional() }))
          .min(1, 'Thêm ít nhất một người.')
          .max(40),
        transactionId: z.uuid().optional(),
        dueDate: z.iso.date().optional(),
      })
      .parse(req.body);
    if (!bankOf(b.payee.bankCode)) throw new HttpError(400, 'unknown_bank', 'Ngân hàng chưa hỗ trợ.');
    // Tránh trùng tên trong một khoản chia (khó biết ai đã trả)
    const keys = b.members.map((m) => m.name.toLocaleLowerCase('vi').replace(/\s+/g, ' '));
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup) throw new HttpError(400, 'duplicate_member', `Có hai người cùng tên "${b.members[keys.indexOf(dup)]!.name}", thêm chữ để phân biệt (vd "Nam A", "Nam B").`);
    if (b.dueDate) assertDue(b.dueDate);
    const sum = b.members.reduce((s, m) => s + m.amount, 0);
    if (sum > b.total) throw new HttpError(400, 'over_total', `Phần các thành viên (${formatVND(sum)}) lớn hơn tổng đã trả (${formatVND(b.total)}).`);
    // Chia từ một khoản chi đã ghi (#14): khoản đó còn lại đúng phần của bạn, phần người khác thành khoản cần thu
    const tx = b.transactionId ? await d.repo.getTransaction(userId, b.transactionId) : null;
    if (b.transactionId) {
      if (!tx) throw new HttpError(404, 'not_found', 'Không tìm thấy giao dịch');
      if (tx.isIncome) throw new HttpError(400, 'not_expense', 'Chỉ chia được khoản chi.');
      if ((await d.repo.listSplits(userId)).some((x) => x.split.transactionId === tx.id)) throw new HttpError(409, 'already_split', 'Khoản chi này đã được chia rồi.');
      if (tx.amount - sum < 1000) {
        throw new HttpError(400, 'own_share_zero', `Phần các thành viên (${formatVND(sum)}) phải nhỏ hơn khoản bạn đã ghi (${formatVND(tx.amount)}), vì phần của bạn vẫn là khoản chi của bạn.`);
      }
    }
    const known = externalByName(await d.repo.listSplits(userId));
    const split = await d.repo.createSplit(
      {
        userId,
        code: newCode(),
        title: b.title,
        total: b.total,
        payeeBank: b.payee.bankCode,
        payeeAccount: b.payee.account,
        payeeName: transferMemo(b.payee.name),
        transactionId: b.transactionId ?? null,
        dueDate: b.dueDate ?? null,
      },
      // Chưa nói có dùng MoMo không: lấy theo lần chia gần nhất với người đó (đặt một lần)
      b.members.map((m) => ({ name: m.name, amount: m.amount, items: m.items || null, external: m.external ?? known.get(m.name.toLocaleLowerCase('vi').replace(/\s+/g, ' ')) ?? null })),
    );
    if (tx) await d.repo.updateTransaction(userId, tx.id, { amount: tx.amount - sum });
    const got = (await d.repo.getSplit(userId, split.id))!;
    res.status(201).json(splitView(got.split, got.members));
  });

  // Đổi hạn trả (null = bỏ hạn)
  r.patch('/splits/:id', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ dueDate: z.iso.date().nullable() }).parse(req.body);
    if (b.dueDate) assertDue(b.dueDate);
    if (!(await d.repo.updateSplit(userId, String(req.params.id), { dueDate: b.dueDate }))) throw new HttpError(404, 'not_found', 'Không tìm thấy');
    const got = (await d.repo.getSplit(userId, String(req.params.id)))!;
    res.json(splitView(got.split, got.members));
  });

  // "(ngoài MoMo)": đặt một lần cho một người, áp cho mọi khoản chia có tên đó
  r.post('/splits/people/external', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ name: z.string().trim().min(1).max(40), external: z.boolean() }).parse(req.body);
    const key = b.name.toLocaleLowerCase('vi').replace(/\s+/g, ' ');
    let n = 0;
    for (const { split, members } of await d.repo.listSplits(userId)) {
      for (const m of members) {
        if (m.name.toLocaleLowerCase('vi').replace(/\s+/g, ' ') !== key) continue;
        await d.repo.updateSplitMember(userId, split.id, m.id, { external: b.external });
        n += 1;
      }
    }
    if (n === 0) throw new HttpError(404, 'not_found', 'Chưa có khoản chia nào với người này.');
    const all = await d.repo.listSplits(userId);
    const body: SplitPeopleResponse = splitPeople(all.map((x) => splitView(x.split, x.members)));
    res.json(body);
  });

  // Bản nháp chia một khoản chi đã ghi (nút "Khoản chung", chat "chia khoản vừa ghi 4 người"): chia đều, gợi ý người hay chia
  r.get('/transactions/:id/split-draft', auth, async (req, res) => {
    const userId = userIdOf(res);
    const q = z.object({ people: z.coerce.number().int().min(2).max(40).optional() }).parse(req.query);
    const tx = await d.repo.getTransaction(userId, String(req.params.id));
    if (!tx || tx.isIncome) throw new HttpError(404, 'not_found', 'Không tìm thấy khoản chi');
    const all = await d.repo.listSplits(userId);
    if (all.some((x) => x.split.transactionId === tx.id)) throw new HttpError(409, 'already_split', 'Khoản chi này đã được chia rồi.');
    const body: SplitDraft = draftForTransaction(tx, q.people ?? 2, [], all.map((x) => splitView(x.split, x.members)));
    res.json(body);
  });

  // Người hay chia cùng (#14): gợi ý tên khi tạo khoản chia, gần đây và nhiều lần nhất trước
  r.get('/splits/people', auth, async (_req, res) => {
    const all = await d.repo.listSplits(userIdOf(res));
    const body: SplitPeopleResponse = splitPeople(all.map((x) => splitView(x.split, x.members)));
    res.json(body);
  });

  r.get('/splits', auth, async (_req, res) => {
    const all = await d.repo.listSplits(userIdOf(res));
    const body: SplitsResponse = { splits: all.map((x) => splitView(x.split, x.members)), reminders: remindersOf(all) };
    res.json(body);
  });

  r.post('/splits/:id/members/:mid', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ paid: z.boolean() }).parse(req.body);
    const got = await d.repo.getSplit(userId, String(req.params.id));
    const m = got?.members.find((x) => x.id === req.params.mid);
    if (!got || !m) throw new HttpError(404, 'not_found', 'Không tìm thấy');
    await d.repo.updateSplitMember(userId, got.split.id, m.id, b.paid ? { paid: m.amount, paidAt: new Date().toISOString(), note: 'Bạn đánh dấu đã trả.' } : { paid: 0, paidAt: null, note: null });
    const after = (await d.repo.getSplit(userId, got.split.id))!;
    res.json(splitView(after.split, after.members));
  });

  // Lời nhắc theo giọng: model viết khung câu có chỗ trống, code điền tên / số tiền / tài khoản.
  r.post('/splits/:id/members/:mid/reminder', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ tone: z.enum(['polite', 'friendly', 'funny']).default('friendly') }).parse(req.body ?? {});
    const got = await d.repo.getSplit(userId, String(req.params.id));
    const m = got?.members.find((x) => x.id === req.params.mid);
    if (!got || !m) throw new HttpError(404, 'not_found', 'Không tìm thấy');
    const bank = bankOf(got.split.payeeBank);
    const out = await writeReminder(d.llm, {
      tone: b.tone,
      title: got.split.title,
      items: m.items,
      days: daysSince(got.split.createdAt),
      name: m.name,
      owed: Math.max(0, m.amount - m.paid),
      memo: memoOf(got.split.code, m.name),
      account: `${bank?.shortName ?? got.split.payeeBank} ${got.split.payeeAccount} (${got.split.payeeName})`,
    });
    const body: SplitReminderResponse = { ...out, tone: b.tone };
    res.json(body);
  });

  r.delete('/splits/:id', auth, async (req, res) => {
    const userId = userIdOf(res);
    const got = await d.repo.getSplit(userId, String(req.params.id));
    if (!got || !(await d.repo.deleteSplit(userId, got.split.id))) throw new HttpError(404, 'not_found', 'Không tìm thấy');
    // Chia từ khoản chi đã ghi: trả khoản đó về số đã ghi ban đầu
    if (got.split.transactionId) {
      const tx = await d.repo.getTransaction(userId, got.split.transactionId);
      const others = got.members.reduce((s, m) => s + m.amount, 0);
      if (tx) await d.repo.updateTransaction(userId, tx.id, { amount: tx.amount + others });
    }
    res.status(204).end();
  });

  // Tiền về (mô phỏng người khác quét QR và chuyển): ghi khoản thu "Được trả lại / chia tiền" rồi đối chiếu.
  r.post('/splits/incoming', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z
      .object({ senderName: z.string().trim().min(1).max(60), amount: Money, memo: z.string().trim().max(60).optional().default('') })
      .parse(req.body);
    const match = await applyIncoming(d.repo, userId, b);
    await d.repo.addTransaction({
      userId,
      amount: b.amount,
      category: 'income_repay' as never,
      merchant: `${transferMemo(b.senderName)} · Chuyển khoản •••• ${String(randomInt(10000)).padStart(4, '0')}`,
      date: todayVN(),
      description: b.memo || null,
      isIncome: true,
    });
    const got = match.splitId ? await d.repo.getSplit(userId, match.splitId) : null;
    const body: SplitIncomingResponse = { match, split: got ? splitView(got.split, got.members) : null };
    res.json(body);
  });

  return r;
}
