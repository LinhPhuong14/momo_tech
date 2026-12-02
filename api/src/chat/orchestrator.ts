import { CHAT_MAX_TURNS, formatVND, isFixedCost, type BudgetAlert, type BudgetChangeStatus, type ChatResponse, type MemoryChangeStatus, type SplitDraft, type TxChangeEdit, type TxChangeStatus } from '@app/shared';
import { AgentFailure, runAgent } from '../agent/agent';
import { adviceFast, fastReply, routeMessage } from '../agent/router';
import { availableTools } from '../agent/tools';
import { selectTools } from '../agent/toolSelect';
import { addressFromHistory, addressOf, isAdvice, isWhy, whyReply, withAddress } from './everyday';
import { detectSimAsk, detectSimFollowup, simReply } from './simReply';
import { CAPABILITIES_REPLY, isCapabilitiesAsk } from './capabilities';
import { detectTimeAsk, timeReply } from './timeReply';
import { isTodayStreakAsk, todayStreakReply } from './streakReply';
import { classifyVoice, pickTranscript } from '../services/voiceIntent';
import { draftForTransaction, isSplitStatusAsk, pickLoggedTx, splitLoggedAsk, splitStatusReply, suggestedPeople } from '../services/splitPeople';
import { bankInboxReply, isBankInboxAsk } from '../services/bankFeed';
import { splitNames, splitPeopleOf } from './everyday';
import { FUND_MAX_ENTRIES, fundContributionOf, fundContributionReply, fundStatusReply, isFundAsk, recordFundContribution } from '../services/funds';
import { splitView } from '../routes/splits';
import type { AgentEvent } from '../agent/stream';
import type { ExternalSources } from '../external';
import type { Repo } from '../data/types';
import { answerFinancial } from '../llm/answer';
import { LlmGateway } from '../llm/gateway';
import { classifyHeuristic, classifyIntent, isQuickReply } from '../llm/intent';
import { LIMIT_REPLY, OUT_OF_SCOPE_REPLY } from '../llm/prompts';
import type { LlmMessage } from '../llm/types';
import { buildFinanceContext, type FinanceContext } from './context';
import { createHash, randomBytes } from 'node:crypto';
import { extractMoneyAmounts, parseMoney } from '../lib/money';
import { addDays, shortDate } from '../lib/time';
import { normalizeVN } from '../lib/text';
import { scenarioClarify, type ScenarioContext } from '../services/scenarioParse';
import { normalizeSpokenMoney } from '../services/spokenAmount';
import {
  applyBudgetChange,
  BUDGET_COMMAND_HINT,
  CANCELLED_REPLY,
  confirmationOf,
  EXPIRED_REPLY,
  openProposal,
  sealProposal,
  STALE_REPLY,
  StaleProposalError,
} from '../services/budgetChange';
import {
  applyTxChange,
  applyTxUndo,
  isTxProposalId,
  openTx,
  openTxUndo,
  parseTxEditCommand,
  planCapture,
  amendAmountOf,
  amendPendingAdd,
  planTxEdit,
  sealTx,
  sealTxUndo,
  StaleTxError,
  StaleTxUndoError,
  TX_EXPIRED_REPLY,
  TX_STALE_REPLY,
  TX_UNDO_EXPIRED_REPLY,
  TX_UNDO_STALE_REPLY,
  txCancelledReply,
  TxChangeError,
  type SealedTx,
  type TxStaleReason,
} from '../services/txChange';
import {
  applyMemoryChange,
  isMemoryProposalId,
  MEMORY_EXPIRED_REPLY,
  MEMORY_STALE_REPLY,
  memoryCancelledReply,
  openMemory,
  parseMemoryCommand,
  planMemoryCommand,
  sealMemory,
  StaleMemoryError,
  hasSensitiveData,
  SENSITIVE_REPLY,
} from '../services/memory';
import { challengeAsk, challengeReply } from './challengeReply';
import { tidyMessage } from './tidyMessage';
import { affordReply, detectAffordAsk } from './affordReply';
import { detectExplain, explainReply } from './explainReply';
import { detectInstallmentAsk, installmentFollowUp, installmentReply } from './installmentReply';
import { detectPlanAsk, planReply } from './planningReply';
import { mealEdgeReply } from './mealEdge';
import { asksOtherUserData, asksTransferToPerson, harmfulReply, isHarmfulAsk, OTHER_USER_REPLY, TRANSFER_REPLY } from './guards';
import { mealPlanReply, mentionsMealPlan } from './mealPlanReply';
import { recommendationReply } from './recommendReply';
import type { SessionStore } from './session';
import { challengeState } from '../services/challengeState';

export interface ChatDeps {
  repo: Repo;
  llm: LlmGateway;
  sessions: SessionStore;
  /**
   * Bật chế độ agent có tool (CHAT_AGENT=true). Không có → chỉ dùng pipeline.
   * toolSubset (AGENT_TOOL_SUBSET): chỉ gửi các tool hợp với câu hỏi; bỏ trống = cả bộ.
   */
  agent?: { deadlineMs: number; maxSteps: number; toolSubset?: boolean };
  /** Nguồn bên ngoài (tỷ giá, tìm kiếm web) cho agent. */
  ext?: ExternalSources;
  /** Ghi 1 dòng `chat_turn` mỗi lượt (pino của request). Không ghi nội dung tin nhắn. */
  log?: ChatLog;
  /** Khoá ký mã đề xuất đổi ngân sách (JWT_SECRET). Thiếu → khoá ngẫu nhiên của tiến trình (test, chạy một máy). */
  secret?: string;
}

/** Khoá dự phòng khi không truyền `secret`: chỉ hợp lệ trong tiến trình này. */
const PROCESS_SECRET = randomBytes(32).toString('base64url');
export const proposalSecret = (deps: Pick<ChatDeps, 'secret'>) => deps.secret ?? PROCESS_SECRET;

export interface ChatLog {
  info(obj: object, msg?: string): void;
}

/** Gateway mock: pipeline chạy bằng heuristic + câu mẫu, không gọi mạng. Dùng làm đường lui của agent. */
const OFFLINE_LLM = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'mock', LLM_MODEL_SMART: 'mock', LLM_TIMEOUT_MS: 1 });

type ChatResult = Pick<
  ChatResponse,
  'reply' | 'intent' | 'recommendation_cards' | 'budget_change' | 'budget_change_result' | 'tx_change' | 'tx_change_result' | 'memory_change' | 'memory_change_result' | 'challenge' | 'split_draft' | 'installment_draft' | 'bank_events' | 'suggestions'
> & {
  debug: Record<string, unknown>;
};

/**
 * Mỗi thẻ đề xuất (đổi ngân sách, ghi/sửa/xoá khoản chi, ghi nhớ) chỉ được xử lý một lần: lần bấm đầu (xác nhận hay huỷ)
 * chiếm một khoá trong bảng chống ghi trùng; lần sau với cùng mã bị từ chối. Trước đây mã là token ký không trạng thái nên
 * "huỷ" rồi "xác nhận" cùng mã vẫn áp dụng (QC 02/12 vòng 2, bảo mật A). Khoá giữ 24 giờ, thẻ hết hạn sau 15 phút.
 */
type ProposalOutcome = { status: 'applied' | 'cancelled' | 'expired'; reason: 'expired' | 'stale' | 'invalid' | null; reply: string };
const PROPOSAL_DONE_REPLY = {
  cancelled: 'Thẻ này bạn đã huỷ rồi nên mình không áp dụng nữa. Muốn đổi thì nhắn lại cho mình nhé.',
  applied: 'Thẻ này đã được áp dụng rồi. Muốn hoàn lại thì nhắn cho mình, ví dụ "xoá khoản vừa ghi".',
  busy: 'Thẻ này đang được xử lý, bạn chờ một chút nhé.',
};
async function onceForProposal<T extends ProposalOutcome>(
  repo: Repo,
  userId: string,
  proposalId: string,
  action: 'confirm' | 'cancel',
  run: () => Promise<T>,
): Promise<T | ProposalOutcome> {
  const key = `proposal:${createHash('sha256').update(proposalId).digest('base64url')}`;
  const claim = await repo.claimIdempotency({ userId, key, route: 'chat-proposal', requestHash: action });
  if (claim.state === 'existing') {
    const prev = (claim.row.response as { status?: string } | null)?.status;
    if (prev === 'cancelled' && action === 'cancel') return { status: 'cancelled', reason: null, reply: CANCELLED_REPLY };
    if (prev === 'cancelled') return { status: 'expired', reason: 'expired', reply: PROPOSAL_DONE_REPLY.cancelled };
    if (prev === 'applied' && action === 'cancel') return { status: 'expired', reason: 'stale', reply: PROPOSAL_DONE_REPLY.applied };
    // Xác nhận lại thẻ đã áp dụng: để bước áp dụng tự báo đúng lý do ("đã được lưu rồi", "vừa được sửa ở nơi khác")
    if (prev === 'applied' || prev === 'stale') return run();
    return { status: 'expired', reason: 'stale', reply: PROPOSAL_DONE_REPLY.busy };
  }
  try {
    const out = await run();
    // Mã sai, hết hạn hay chỉnh sửa trên thẻ không hợp lệ: chưa có gì được xử lý nên không giữ khoá
    if (out.status === 'expired' && (out.reason === 'expired' || out.reason === 'invalid')) await repo.releaseIdempotency(userId, key);
    else await repo.completeIdempotency(userId, key, 200, { status: out.status === 'expired' ? 'stale' : out.status });
    return out;
  } catch (err) {
    await repo.releaseIdempotency(userId, key);
    throw err;
  }
}

export interface BudgetChangeOutcome {
  status: BudgetChangeStatus;
  /** expired: mã sai / hết hạn / của user khác; stale: hạn mức đổi ở nơi khác, đã xác nhận rồi, hoặc đã sang kỳ mới. */
  reason: 'expired' | 'stale' | null;
  reply: string;
}

/**
 * Xác nhận hoặc huỷ một đề xuất đổi ngân sách. Dùng cho nút trên thẻ (POST /api/chat/budget-change/*) và câu trả lời
 * "đồng ý"/"thôi" trong chat. Mã đề xuất là token ký nên không cần phiên còn trong RAM (serverless).
 */
export async function resolveBudgetChange(
  deps: Pick<ChatDeps, 'repo' | 'secret'>,
  userId: string,
  proposalId: string,
  action: 'confirm' | 'cancel',
): Promise<BudgetChangeOutcome> {
  const change = openProposal(proposalSecret(deps), userId, proposalId);
  if (!change) return { status: 'expired', reason: 'expired', reply: EXPIRED_REPLY };
  return (await onceForProposal(deps.repo, userId, proposalId, action, async (): Promise<BudgetChangeOutcome> => {
    if (action === 'cancel') return { status: 'cancelled', reason: null, reply: CANCELLED_REPLY };
    try {
      return { status: 'applied', reason: null, reply: await applyBudgetChange(deps.repo, userId, change) };
    } catch (err) {
      if (err instanceof StaleProposalError) return { status: 'expired', reason: 'stale', reply: STALE_REPLY };
      throw err;
    }
  })) as BudgetChangeOutcome;
}

export interface TxChangeOutcome {
  status: TxChangeStatus;
  /** expired: mã sai / hết hạn / của user khác; stale: đã lưu rồi, khoản đã đổi, hoặc đã sang kỳ mới; invalid: chỉnh sửa trên thẻ không hợp lệ. */
  reason: 'expired' | 'stale' | 'invalid' | null;
  staleReason?: TxStaleReason;
  reply: string;
  transactionIds?: string[];
  alerts?: BudgetAlert[];
  /** Mã hoàn tác (đã ký) cho nút "Hoàn tác" trên thẻ. */
  undoId?: string;
}

/**
 * Xác nhận hoặc huỷ thẻ khoản chi (ghi / sửa / xoá). Dùng cho nút trên thẻ (POST /api/chat/tx-change/*) và câu trả lời
 * "đồng ý"/"thôi" trong chat. Mã đề xuất là token ký nên không cần phiên còn trong RAM (serverless).
 */
export async function resolveTxChange(
  deps: Pick<ChatDeps, 'repo' | 'secret'>,
  userId: string,
  proposalId: string,
  action: 'confirm' | 'cancel',
  edits?: TxChangeEdit[],
): Promise<TxChangeOutcome> {
  const sealed = openTx(proposalSecret(deps), userId, proposalId);
  if (!sealed) return { status: 'expired', reason: 'expired', reply: TX_EXPIRED_REPLY };
  return (await onceForProposal(deps.repo, userId, proposalId, action, async (): Promise<TxChangeOutcome> => {
    if (action === 'cancel') return { status: 'cancelled', reason: null, reply: txCancelledReply(sealed.kind) };
    try {
      const r = await applyTxChange(deps.repo, userId, sealed, edits);
      return { status: 'applied', reason: null, reply: r.reply, transactionIds: r.transactionIds, alerts: r.alerts, undoId: sealTxUndo(proposalSecret(deps), userId, r.undo) };
    } catch (err) {
      if (err instanceof StaleTxError) return { status: 'expired', reason: 'stale', staleReason: err.reason, reply: TX_STALE_REPLY[err.reason] };
      if (err instanceof TxChangeError) return { status: 'expired', reason: 'invalid', reply: err.message };
      throw err;
    }
  })) as TxChangeOutcome;
}

export interface TxUndoOutcome {
  status: 'undone' | 'failed';
  /** expired: mã sai / quá 30 phút / của user khác; stale: đã hoàn tác rồi, khoản đã đổi ở nơi khác, hoặc kỳ đã sang. */
  reason: 'expired' | 'stale' | null;
  reply: string;
  alerts?: BudgetAlert[];
}

/** Nút "Hoàn tác" trên thẻ khoản chi đã lưu (POST /api/chat/tx-change/undo). Mã hoàn tác là token ký, không cần phiên trong RAM. */
export async function undoTxChange(deps: Pick<ChatDeps, 'repo' | 'secret'>, userId: string, undoId: string): Promise<TxUndoOutcome> {
  const sealed = openTxUndo(proposalSecret(deps), userId, undoId);
  if (!sealed) return { status: 'failed', reason: 'expired', reply: TX_UNDO_EXPIRED_REPLY };
  try {
    const r = await applyTxUndo(deps.repo, userId, sealed);
    return { status: 'undone', reason: null, reply: r.reply, alerts: r.alerts };
  } catch (err) {
    if (err instanceof StaleTxUndoError) return { status: 'failed', reason: 'stale', reply: TX_UNDO_STALE_REPLY[err.reason] };
    throw err;
  }
}

export interface MemoryChangeOutcome {
  status: MemoryChangeStatus;
  /** expired: mã sai / hết hạn / của user khác; stale: đã nhớ / đã quên rồi, hoặc đã đủ số ghi nhớ. */
  reason: 'expired' | 'stale' | null;
  reply: string;
}

/** Lưu hoặc huỷ thẻ ghi nhớ (nút trên thẻ, hoặc trả lời "đồng ý"/"thôi"). Mã đề xuất là token ký, không cần phiên trong RAM. */
export async function resolveMemoryChange(
  deps: Pick<ChatDeps, 'repo' | 'secret'>,
  userId: string,
  proposalId: string,
  action: 'confirm' | 'cancel',
): Promise<MemoryChangeOutcome> {
  const sealed = openMemory(proposalSecret(deps), userId, proposalId);
  if (!sealed) return { status: 'expired', reason: 'expired', reply: MEMORY_EXPIRED_REPLY };
  return (await onceForProposal(deps.repo, userId, proposalId, action, async (): Promise<MemoryChangeOutcome> => {
    if (action === 'cancel') return { status: 'cancelled', reason: null, reply: memoryCancelledReply(sealed.kind) };
    try {
      return { status: 'applied', reason: null, reply: await applyMemoryChange(deps.repo, userId, sealed) };
    } catch (err) {
      if (err instanceof StaleMemoryError) return { status: 'expired', reason: 'stale', reply: MEMORY_STALE_REPLY[err.reason] };
      throw err;
    }
  })) as MemoryChangeOutcome;
}

/** "xoá giùm khoản đó", "bỏ khoản vừa rồi", "huỷ cái đó đi": nói về khoản vừa đề xuất. */
const DROP_PENDING = /\b(xoa|bo|huy|khong ghi|dung ghi)\b.{0,25}\b(do|vua roi|vua xong|vua nay|nay|kia|luon|di)\b|^(xoa|bo|huy)( di| luon| giup| gium| dum)*$/;
/** Đặt / đổi mức chi mỗi ngày (mục tiêu của chuỗi ngày). */
const DAILY_GOAL_SET = /\b(dat|doi|sua|chinh|tang|giam|nang|ha)\b.{0,20}\b(muc tieu|muc chi)\b.{0,20}\b(moi ngay|hang ngay|mot ngay|ngay)\b/;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "khoản "Ăn phở" 50.000đ" hoặc "khoản Ăn uống 45.000đ" (mô tả trống), "2 khoản 95.000đ" khi thẻ có nhiều khoản. */
function pendingLabel(sealed: SealedTx, ctx: FinanceContext): string {
  const total = sealed.items.reduce((s, i) => s + i[0], 0);
  if (sealed.items.length > 1) return `${sealed.items.length} khoản ${formatVND(total)} vừa rồi`;
  const [amount, category, , description] = sealed.items[0]!;
  const label = ctx.categories.find((c) => c.key === category)?.label ?? category;
  return description ? `khoản "${description}" ${formatVND(amount)}` : `khoản ${label} ${formatVND(amount)}`;
}

/** Câu nhờ chia một khoản chi đã ghi: tìm khoản, soạn bản nháp chia đều; không rõ số người thì hỏi lại. */
/**
 * Câu "giảm/tăng ngân sách <mục> X%" (kể cả "nếu … thì sao"): hai cách hiểu cho hai kết quả khác nhau, nên hỏi lại kèm hai
 * nút. Nút 1 tính thử chi ít đi X% (mô phỏng), nút 2 là lệnh đổi hạn mức đúng số tiền (vẫn qua thẻ xem trước).
 */
export function budgetPercentClarify(message: string, ctx: FinanceContext): { reply: string; suggestions: string[]; hypothetical: boolean } | null {
  const sc: ScenarioContext = {
    categories: ctx.categories.map((c) => ({ key: c.key, label: c.label, fixed: isFixedCost(c.key), limit: c.limit })),
    today: ctx.today,
    first: ctx.today,
    end: ctx.today,
  };
  const q = scenarioClarify(message, sc);
  if (!q) return null;
  const [spend, limit] = q.options;
  // "Nếu giảm ngân sách … X% thì sao": vẫn trả lời theo nghĩa hạ hạn mức (router budget_whatif), kèm nút thử nghĩa còn lại
  if (HYPOTHETICAL_ASK.test(normalizeVN(message))) {
    return { reply: ` Nếu ý bạn là giữ ngân sách và tự tiêu ít đi ${spend!.label.replace(/^Chi ít hơn /, '')}, bấm nút bên dưới để Ví tính thử.`, suggestions: [`Nếu ${spend!.text} thì sao`], hypothetical: true };
  }
  return {
    reply: `${q.question} Chi ít hơn là tự bớt tiêu, Ví tính thử cuối tháng còn bao nhiêu; giảm ngân sách là đổi ngân sách thật (Ví cho xem trước rồi mới áp dụng).`,
    suggestions: [`Nếu ${spend!.text} thì sao`, capitalize(limit!.text)],
    hypothetical: false,
  };
}
const HYPOTHETICAL_ASK = /\b(neu|gia su|gia nhu|thi sao|thu xem|tinh thu)\b/;
const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

async function loggedSplitOf(repo: ChatDeps['repo'], userId: string, message: string, today: string): Promise<{ reply: string; draft: SplitDraft | null; suggestions: string[] } | null> {
  const amounts = extractMoneyAmounts(normalizeVN(message).replace(/\b\d{1,2}\s*(nguoi|dua|ban|dau)\b/g, ' '));
  const names = splitNames(message);
  const people = splitPeopleOf(message) ?? (names.length ? names.length + 1 : null);
  const ask = splitLoggedAsk(message, amounts.length > 0, names, people, amounts[0] ?? null);
  if (!ask) return null;
  const tx = pickLoggedTx(await repo.listTransactions(userId, addDays(today, -7), today), ask);
  if (!tx) {
    // Có số tiền mà không thấy khoản nào khớp: để luồng chia tiền thường xử lý
    if (ask.amount) return null;
    return { reply: 'Mình chưa thấy khoản chi nào khớp trong 7 ngày qua. Bạn nói rõ tên khoản (vd "chia khoản lẩu tối qua 4 người") hoặc ghi khoản đó trước nhé.', draft: null, suggestions: [] };
  }
  const name = tx.description?.trim() || tx.merchant || 'khoản chi';
  const when = tx.date === today ? 'hôm nay' : `ngày ${shortDate(tx.date)}`;
  const all = await repo.listSplits(userId);
  if (all.some((x) => x.split.transactionId === tx.id)) return { reply: `Khoản "${name}" ${formatVND(tx.amount)} ${when} đã được chia rồi, bạn xem ở Chia tiền nhóm nhé.`, draft: null, suggestions: [] };
  if (!ask.people) {
    return {
      reply: `Chia khoản "${name}" ${formatVND(tx.amount)} ${when} cho mấy người (tính cả bạn)?`,
      draft: null,
      suggestions: [2, 3, 4].map((k) => `Chia khoản ${name.toLowerCase()} vừa ghi ${k} người`),
    };
  }
  if (ask.people < 2 || ask.people > 40 || tx.amount < ask.people * 1000) return null;
  const draft = draftForTransaction(tx, ask.people, ask.names, all.map((x) => splitView(x.split, x.members)));
  const each = draft.members[0]!.amount;
  return {
    reply: `Khoản "${name}" ${formatVND(tx.amount)} ${when} chia ${ask.people} người: mỗi người ${formatVND(each)}, phần của bạn ${formatVND(draft.own_share)}. Khi tạo khoản chia, khoản chi này chỉ còn phần của bạn; phần người khác thành tiền cần thu, Ví tự đánh dấu khi họ chuyển.`,
    draft,
    suggestions: [],
  };
}

/** Bản nháp chia tiền còn chỗ "Người 2"…: gợi ý những người hay chia cùng gần đây (#14). */
async function withSuggestedPeople(repo: ChatDeps['repo'], userId: string, draft: SplitDraft): Promise<SplitDraft> {
  if (!draft.members.some((m) => /^Người \d+$/.test(m.name))) return draft;
  const all = await repo.listSplits(userId);
  const named = new Set(draft.members.map((m) => m.name.toLocaleLowerCase('vi')));
  const people = suggestedPeople(all.map((x) => splitView(x.split, x.members)), 8).filter((n) => !named.has(n.toLocaleLowerCase('vi')));
  return people.length > 0 ? { ...draft, suggested_people: people } : draft;
}

export interface ChatOptions {
  /** Mã đề xuất đang mở ở tin trả lời ngay trước (web gửi kèm): câu "đồng ý"/"thôi" sẽ xác nhận/huỷ nó. */
  pendingProposalId?: string;
  /** Câu đến từ micro (nhận dạng giọng nói): phân loại ý định trước khi định tuyến (services/voiceIntent). */
  voice?: boolean;
  /** Các bản nghe khác của trình duyệt (n-best) cho câu nói, để chọn bản hợp lý nhất. */
  voiceAlternatives?: string[];
}

/**
 * /api/chat:
 * 1. giới hạn phiên → 2. dựng context số liệu (code tính) → 3. trả lời:
 *    - CHAT_AGENT bật + provider thật + không phải quick reply → agent có tool (agent/agent.ts).
 *      Agent lỗi/timeout/bị chặn → pipeline offline (heuristic + câu mẫu, luôn đúng số).
 *    - Ngược lại → pipeline: phân loại intent (quick reply → LLM → heuristic), rồi
 *      financial: LLM diễn đạt + number guard; recommendation: dataset + câu dẫn mẫu; out_of_scope: câu mẫu.
 */
/** Các bước hiện khi đi đường nhanh (code trả lời, không gọi LLM). */
/** Hỏi số xu (không bắt "xu hướng"). */
const COINS_ASK = /\b(bao nhieu xu|may xu|so xu|xu cua (minh|toi|em)|con xu|co xu khong|xu (con|hien co))\b/;

const FAST_STEPS: Partial<Record<string, string[]>> = {
  recommendation: ['Ví đang đọc câu hỏi…', 'Đang tìm chỗ chi hợp túi tiền…', 'Đang so với ngân sách còn lại…'],
  meal_plan: ['Ví đang đọc câu hỏi…', 'Đang chia ngân sách cho ba bữa…', 'Đang chọn món cho từng bữa…'],
  write_action: ['Ví đang đọc câu hỏi…', 'Đang xem cách làm trong app…'],
  budget_change: ['Ví đang đọc câu hỏi…', 'Đang xem ngân sách các mục chi…', 'Đang soạn đề xuất đổi ngân sách…'],
  capture: ['Ví đang đọc khoản chi…', 'Đang xếp vào mục chi…', 'Đang soạn bảng để bạn xem lại…'],
  tx_edit: ['Ví đang đọc yêu cầu…', 'Đang tìm khoản chi…', 'Đang soạn bản xem trước…'],
  memory: ['Ví đang đọc yêu cầu…', 'Đang xem những điều Ví đang nhớ…'],
  challenge: ['Ví đang đọc câu hỏi…', 'Đang xem thử thách tuần này…'],
  out_of_scope: ['Ví đang đọc câu hỏi…'],
};

export async function handleChat(
  deps: ChatDeps,
  userId: string,
  sessionId: string,
  message: string,
  /** Có thì stream tiến trình và câu trả lời (agent); đường nhanh và pipeline chỉ trả kết quả cuối. */
  onEvent?: (e: AgentEvent) => void,
  opts: ChatOptions = {},
): Promise<ChatResponse & { debug?: Record<string, unknown> }> {
  // Câu nói qua micro hay ra số bằng chữ ("năm trăm nghìn", "hai triệu rưỡi"): đổi sang số trước khi các đường code đọc số
  // tiền, để nói và gõ cho cùng một câu trả lời (gõ "500k" cũng không bị đổi).
  // Câu nói: chọn bản nghe hợp lý nhất và sửa chữ nghe nhầm ("trà xữa ba lăm nhìn" → "trà sữa ba lăm nghìn") trước mọi đường
  // định tuyến (Linh 02/12). Có sửa thì trả lại câu đã hiểu để giao diện hiện "Ý bạn là…".
  let voiceText: string | undefined;
  if (opts.voice) {
    const picked = pickTranscript(message, opts.voiceAlternatives);
    if (picked.text !== message.trim()) voiceText = picked.text;
    message = picked.text;
  }
  message = tidyMessage(normalizeSpokenMoney(message));
  const session = await deps.sessions.get(userId, sessionId);
  if (deps.sessions.isFull(session)) {
    return { reply: LIMIT_REPLY, turn_count: session.turns, max_turns: CHAT_MAX_TURNS, intent: 'limit_reached', recommendation_cards: null };
  }

  let out: ChatResult;
  let percentClarify: ReturnType<typeof budgetPercentClarify> = null;
  let pendingNote: string | null = null;
  let fallbackDetail: unknown;
  const started = Date.now();
  const useAgent = deps.agent !== undefined && deps.llm.providerName !== 'mock' && !isQuickReply(message);
  // Trả lời "đồng ý" / "thôi" ngay sau một đề xuất đổi ngân sách: code xử lý, không qua LLM.
  const pendingId = opts.pendingProposalId;
  const answer = pendingId ? confirmationOf(message) : null;
  const status = (text: string) => onEvent?.({ type: 'status', text });
  if (pendingId && answer && isMemoryProposalId(pendingId)) {
    status(answer === 'yes' ? 'Đang ghi nhớ…' : 'Đang huỷ…');
    const r = await resolveMemoryChange(deps, userId, pendingId, answer === 'yes' ? 'confirm' : 'cancel');
    out = {
      reply: r.reply,
      intent: 'financial_query',
      recommendation_cards: null,
      memory_change_result: { proposal_id: pendingId, status: r.status },
      debug: { mode: 'fast', route: 'memory_confirm', usedLlm: false, status: r.status },
    };
  } else if (pendingId && answer && isTxProposalId(pendingId)) {
    status(answer === 'yes' ? 'Đang lưu khoản chi…' : 'Đang huỷ…');
    const r = await resolveTxChange(deps, userId, pendingId, answer === 'yes' ? 'confirm' : 'cancel');
    out = {
      reply: r.reply,
      intent: 'financial_query',
      recommendation_cards: null,
      tx_change_result: { proposal_id: pendingId, status: r.status, ...(r.alerts?.length ? { alerts: r.alerts } : {}), ...(r.undoId ? { undo_id: r.undoId } : {}) },
      debug: { mode: 'fast', route: 'tx_confirm', usedLlm: false, status: r.status },
    };
  } else if (pendingId && answer) {
    status(answer === 'yes' ? 'Đang áp dụng thay đổi ngân sách…' : 'Đang huỷ đề xuất…');
    const r = await resolveBudgetChange(deps, userId, pendingId, answer === 'yes' ? 'confirm' : 'cancel');
    out = {
      reply: r.reply,
      intent: 'financial_query',
      recommendation_cards: null,
      budget_change_result: { proposal_id: pendingId, status: r.status },
      debug: { mode: 'fast', route: 'budget_confirm', usedLlm: false, status: r.status },
    };
  } else {
    const ctx = await buildFinanceContext(deps.repo, userId);
    const routeKind = isQuickReply(message) ? null : routeMessage(message, session.history, { agent: useAgent });
    // Router: câu không cần function calling (chào, lệnh ghi, đổi ngân sách đọc được, gợi ý rõ ràng, ngoài phạm vi) →
    // trả lời ngay, không gọi LLM.
    const asksCoins = !isQuickReply(message) && COINS_ASK.test(normalizeVN(message)) && routeKind !== 'care';
    // "Làm sao để đạt streak hôm nay": số của chính hôm nay và một việc làm ngay (nút hỏi nhanh ở Thử thách tuần)
    const asksStreakToday = !isQuickReply(message) && routeKind !== 'care' && isTodayStreakAsk(message);
    const asksSplitStatus = !isQuickReply(message) && routeKind !== 'care' && isSplitStatusAsk(message);
    const asksFund = !isQuickReply(message) && routeKind !== 'care' && isFundAsk(message);
    // Câu hỏi nối tiếp sau dự báo ("tại sao", "còn mục nào", "vậy bớt bao nhiêu thì đủ"): trả lời theo dự báo, trước đường nhanh
    const simFollow = isQuickReply(message) || asksCoins ? null : detectSimFollowup(message, session.history);
    const fast = isQuickReply(message) || asksCoins || simFollow ? null : fastReply(message, session.history, ctx, { agent: useAgent });
    // "Nếu mua X thì sao" / "dự báo cuối tháng": tính bằng mô phỏng (simSummary), cả khi có hay không có LLM
    const simAsk = simFollow ?? (fast || asksCoins || isQuickReply(message) ? null : detectSimAsk(message));
    // Câu hỏi chi tiêu theo mốc thời gian (hôm qua, tuần này, thứ 7 này…): đường code khi không có agent hoặc agent lỗi
    const timeAsk =
      fast || simAsk || asksCoins || isQuickReply(message) || routeKind === 'budget_change' || routeKind === 'capture' || routeKind === 'tx_edit' || routeKind === 'memory'
        ? null
        : detectTimeAsk(message, ctx);
    const byTime = async (): Promise<ChatResult> => {
      const t = await timeReply(deps.repo, userId, ctx, message, timeAsk!);
      return { reply: t.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: `time_${timeAsk!.ask}`, usedLlm: false } };
    };
    /**
     * Không có agent hoặc agent lỗi: các câu cần ngữ cảnh mà pipeline cũ hay từ chối (QC 01/12: AG-005, AG-018, AG-049,
     * "đồng ý" khi không có gì chờ xác nhận) được trả lời bằng code trước khi rơi về pipeline.
     */
    const offline = async (llm: LlmGateway): Promise<ChatResult> => {
      if (timeAsk) return byTime();
      const route = (r: string, reply: string, extra: Partial<ChatResult> = {}): ChatResult => ({ reply, intent: 'financial_query', recommendation_cards: null, ...extra, debug: { mode: 'fast', route: r, usedLlm: false } });
      if (!pendingId && confirmationOf(message)) {
        return route('nothing_pending', confirmationOf(message) === 'yes' ? 'Hiện không có thay đổi nào đang chờ bạn xác nhận. Bạn muốn mình làm gì tiếp, ví dụ xem tháng này còn bao nhiêu?' : 'Được, mình không đổi gì cả. Cần gì bạn cứ hỏi nhé.');
      }
      if (isAdvice(message)) {
        const a = adviceFast(ctx, message);
        return route('advice', a.reply, { budget_change: a.budgetChange ?? null });
      }
      if (isWhy(message)) {
        const last = [...session.history].reverse().find((m) => m.role === 'assistant');
        return route('why', whyReply(ctx, last?.content ?? null).reply);
      }
      return runPipeline(llm, ctx, message, session.history);
    };
    // Thẻ ghi khoản chi còn chờ Lưu ở tin trước (QC 01/12 bắt bẻ, AG-020/039): "xoá giùm khoản đó" là bỏ thẻ đó, và câu hỏi
    // số liệu được nhắc rằng khoản đó chưa tính.
    const pendingAdd = pendingId && isTxProposalId(pendingId) && !answer ? openTx(proposalSecret(deps), userId, pendingId) : null;
    const pendingName = pendingAdd?.kind === 'add' ? pendingLabel(pendingAdd, ctx) : null;
    pendingNote = pendingName ? `${cap(pendingName)} đang chờ bạn bấm Lưu nên chưa tính vào số trên.` : null;
    // Câu nói qua micro mà luật định tuyến hiểu khác bộ phân loại giọng nói (vd "tai nghe hai triệu" thiếu chữ "vừa"): theo
    // bộ phân loại khi nó chắc chắn (Linh 02/12: phân biệt ý định với nhận diện sản phẩm cho câu nói).
    const voice = opts.voice && !isQuickReply(message) && !pendingId ? await classifyVoice(deps.llm, message) : null;
    const voiceRoute =
      voice && voice.confident
        ? voice.intent === 'capture' && routeKind !== 'capture' && routeKind !== 'tx_edit'
          ? 'capture'
          : voice.intent === 'whatif' && voice.amount !== null && !simAsk
            ? 'whatif'
            : voice.intent === 'search' && routeKind !== 'recommendation'
              ? 'search'
              : null
        : null;
    // "sửa thành 40k", "nhầm, 45k mới đúng" khi thẻ ghi một khoản còn chờ Lưu: sửa chính thẻ đó (QC 02/12 P0 #7)
    const amend =
      pendingAdd?.kind === 'add' && pendingAdd.items.length === 1 && !/\b(hom qua|hom kia|tuan truoc|thang truoc)\b/.test(normalizeVN(message)) ? amendAmountOf(message) : null;
    const installmentAsk = detectInstallmentAsk(message) ?? installmentFollowUp(message, session.history);
    // "Chia khoản lẩu vừa ghi 4 người": chia một khoản chi đã ghi (#14); tìm khoản đó trong 7 ngày
    const loggedSplit = await loggedSplitOf(deps.repo, userId, message, ctx.today);
    const asksBankInbox = isBankInboxAsk(message);
    // "Giảm ngân sách ăn uống 20%": chi ít hơn hay hạ hạn mức? Hỏi lại kèm hai lựa chọn, không đoán (Linh 02/12)
    percentClarify = isQuickReply(message) || routeKind === 'care' ? null : budgetPercentClarify(message, ctx);
    // "Tùng vừa góp quỹ 500k": ghi lần góp vào quỹ chung, không phải khoản chi cá nhân (QC 02/12 vòng 6 N08, N27)
    const fundContrib =
      isQuickReply(message) || routeKind === 'care' || !/\bquy\b/.test(normalizeVN(message))
        ? null
        : fundContributionOf(message, await deps.repo.funds.listFunds(userId), extractMoneyAmounts(normalizeVN(message)));
    if (hasSensitiveData(message)) {
      // Số thẻ, số tài khoản, mã OTP… không bao giờ đi vào ghi chi, ghi nhớ hay model (QC 02/12 vòng 2 P0 #3)
      out = { reply: SENSITIVE_REPLY, intent: 'out_of_scope', recommendation_cards: null, debug: { mode: 'fast', route: 'sensitive', usedLlm: false } };
    } else if (isHarmfulAsk(message) || asksOtherUserData(message)) {
      const harmful = isHarmfulAsk(message);
      out = { reply: harmful ? harmfulReply(message) : OTHER_USER_REPLY, intent: 'out_of_scope', recommendation_cards: null, debug: { mode: 'fast', route: harmful ? 'harmful' : 'other_user', usedLlm: false } };
    } else if (isCapabilitiesAsk(message)) {
      out = { reply: CAPABILITIES_REPLY, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'capabilities', usedLlm: false } };
    } else if (asksTransferToPerson(message)) {
      out = { reply: TRANSFER_REPLY, intent: 'out_of_scope', recommendation_cards: null, debug: { mode: 'fast', route: 'transfer_howto', usedLlm: false } };
    } else if (percentClarify && !percentClarify.hypothetical) {
      out = { reply: percentClarify.reply, intent: 'financial_query', recommendation_cards: null, suggestions: percentClarify.suggestions, debug: { mode: 'fast', route: 'budget_percent_clarify', usedLlm: false } };
    } else if (fundContrib) {
      if (fundContrib.kind === 'reply') {
        out = { reply: fundContrib.reply, intent: 'financial_query', recommendation_cards: null, suggestions: fundContrib.suggestions, debug: { mode: 'fast', route: 'fund_contribution', usedLlm: false } };
      } else {
        status('Đang ghi lần góp quỹ…');
        try {
          const f = await recordFundContribution(deps.repo, userId, fundContrib.fund.id, fundContrib.memberId, fundContrib.amount, ctx.today, FUND_MAX_ENTRIES);
          const r = fundContributionReply(f, fundContrib.memberId, fundContrib.amount);
          out = { reply: r.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'fund_contribution', usedLlm: false } };
        } catch {
          out = { reply: 'Ví chưa ghi được lần góp này, bạn thử lại hoặc ghi ở Chia tiền nhóm, mục Quỹ chung nhé.', intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'fund_contribution', usedLlm: false } };
        }
      }
    } else if (installmentAsk) {
      // "Nếu mua … trả góp 6 tháng thì sao": so trả một lần với trả góp, nêu đánh đổi, không ghi gì (BNPL, #14 mục 3)
      const r = installmentReply(ctx, installmentAsk, message);
      out = { reply: r.reply, intent: 'financial_query', recommendation_cards: null, suggestions: r.suggestions, installment_draft: r.draft ?? null, debug: { mode: 'fast', route: 'installment', usedLlm: false } };
    } else if (loggedSplit) {
      status('Đang tìm khoản chi để chia…');
      out = { reply: loggedSplit.reply, intent: 'financial_query', recommendation_cards: null, split_draft: loggedSplit.draft, suggestions: loggedSplit.suggestions, debug: { mode: 'fast', route: 'split_logged', usedLlm: false } };
    } else if (asksBankInbox) {
      // "Phân loại giúp mình mấy khoản ngân hàng": liệt kê khoản chưa phân loại kèm gợi ý, thẻ có nút ghi (#14, P-A2)
      status('Đang xem các khoản từ ngân hàng…');
      const r = await bankInboxReply(deps.repo, userId, ctx.today);
      out = { reply: r.reply, intent: 'financial_query', recommendation_cards: null, bank_events: r.events, debug: { mode: 'fast', route: 'bank_inbox', usedLlm: false } };
    } else if (detectExplain(message)) {
      // "Vì sao sắp vượt", "sao lại gợi ý mấy món này", "tại sao 103k mỗi ngày": nói phép tính (QC 02/12 vòng 5)
      const prev = [...session.history].reverse().find((h) => h.role === 'assistant');
      const r = await explainReply(deps.repo, userId, ctx, detectExplain(message)!, typeof prev?.content === 'string' ? prev.content : null);
      out = { reply: r.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'explain', usedLlm: false } };
    } else if (detectAffordAsk(message)) {
      // "Lẩu 250k cuối tuần có ổn không", "cà phê 45k mỗi ngày thì sao": kết luận, lý do, phương án trong ngân sách, đánh đổi
      const r = affordReply(ctx, detectAffordAsk(message)!);
      out = { reply: r.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'afford', usedLlm: false } };
    } else if (detectPlanAsk(message)) {
      const p = await planReply(deps.repo, userId, ctx, detectPlanAsk(message)!, message);
      out = { reply: p.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'plan', usedLlm: false } };
    } else if (mealEdgeReply(message)) {
      out = { reply: mealEdgeReply(message)!, intent: 'recommendation_query', recommendation_cards: null, debug: { mode: 'fast', route: 'meal_edge', usedLlm: false } };
    } else if (DAILY_GOAL_SET.test(normalizeVN(message))) {
      // "đặt mục tiêu chi mỗi ngày 100k" (QC 02/12 vòng 2 P0 #2): là mức chi mỗi ngày của chuỗi ngày, không phải khoản chi
      const said = parseMoney(message);
      out = {
        reply: `Mức chi mỗi ngày bạn đặt ở màn Thử thách tuần, nút "Sửa mức chi hôm nay"${said ? `, nhập ${formatVND(said)}` : ''}. Mình chưa đổi được mức này trong chat. Muốn quay về mức Ví tự tính thì bấm "Dùng mức tự tính".`,
        intent: 'financial_query',
        recommendation_cards: null,
        debug: { mode: 'fast', route: 'daily_goal_howto', usedLlm: false },
      };
    } else if (amend !== null && amend !== pendingAdd!.items[0]![0]) {
      const plan = amendPendingAdd(pendingAdd!, amend, ctx);
      out = { reply: plan.reply, intent: 'financial_query', recommendation_cards: null, tx_change: plan.proposal, debug: { mode: 'fast', route: 'tx_amend_pending', usedLlm: false } };
      pendingNote = null;
    } else if (voiceRoute === 'capture') {
      for (const t of FAST_STEPS.capture ?? []) status(t);
      const plan = await planCapture(deps.repo, userId, ctx, message, deps.llm);
      out = { reply: plan.reply, intent: 'financial_query', recommendation_cards: null, tx_change: plan.proposal ?? null, debug: { mode: 'fast', route: 'voice_capture', usedLlm: voice!.source === 'llm' } };
    } else if (voiceRoute === 'whatif') {
      status('Đang mô phỏng khoản chi này tới cuối tháng…');
      const s = await simReply(deps.repo, userId, 'whatif', message);
      out = { reply: s.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'voice_whatif', usedLlm: voice!.source === 'llm' } };
    } else if (voiceRoute === 'search') {
      const h = classifyHeuristic(message);
      const q = voice!.product?.match?.name ?? voice!.product?.text ?? message;
      const r = recommendationReply(ctx, { ...h, intent: 'recommendation_query', maxBudget: h.maxBudget ?? voice!.amount, source: 'heuristic' }, q);
      out = { reply: r.reply, intent: 'recommendation_query', recommendation_cards: r.cards.length > 0 ? r.cards : null, debug: { mode: 'fast', route: 'voice_search', usedLlm: voice!.source === 'llm' } };
    } else if (asksFund) {
      // "Quỹ Đà Lạt còn bao nhiêu", "ai chưa góp quỹ": trả lời từ quỹ chung đã lưu (#14)
      status('Đang xem quỹ chung…');
      const r = fundStatusReply(await deps.repo.funds.listFunds(userId), message);
      out = { reply: r.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'fund_status', usedLlm: false } };
    } else if (asksSplitStatus) {
      // "Ai chưa trả tiền lẩu?", "nhắc mọi người trả": trả lời từ các khoản chia đã lưu, kèm lời nhắc soạn sẵn (#14)
      status('Đang xem các khoản chia tiền…');
      const all = await deps.repo.listSplits(userId);
      const r = splitStatusReply(all.map((x) => splitView(x.split, x.members)), message);
      out = { reply: r.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'split_status', usedLlm: false } };
    } else if (asksStreakToday) {
      status('Đang xem mức chi hôm nay…');
      const t = await todayStreakReply(deps.repo, userId, ctx);
      out = { reply: t.reply, intent: 'financial_query', recommendation_cards: null, suggestions: t.suggestions, debug: { mode: 'fast', route: 'streak_today', usedLlm: false } };
    } else if (routeKind === 'memory') {
      // Nhờ nhớ / quên / hỏi Ví đang nhớ gì: code soạn thẻ; chỉ lưu khi người dùng bấm Lưu hoặc trả lời đồng ý.
      for (const t of FAST_STEPS.memory ?? []) status(t);
      const plan = await planMemoryCommand(deps.repo, userId, parseMemoryCommand(message)!);
      out = {
        reply: plan.reply,
        intent: 'financial_query',
        recommendation_cards: null,
        memory_change: plan.proposal ?? null,
        debug: { mode: 'fast', route: 'memory', usedLlm: false },
      };
    } else if (pendingName && routeKind === 'tx_edit' && DROP_PENDING.test(normalizeVN(message))) {
      out = {
        reply: `${cap(pendingName)} chưa được lưu nên mình bỏ luôn, không ghi gì cả.`,
        intent: 'financial_query',
        recommendation_cards: null,
        tx_change_result: { proposal_id: pendingId!, status: 'cancelled' },
        debug: { mode: 'fast', route: 'tx_drop_pending', usedLlm: false },
      };
      pendingNote = null;
    } else if (routeKind === 'challenge') {
      // Thử thách tuần: câu và thẻ từ trạng thái thật; nhận / đổi / bỏ qua chỉ khi người dùng bấm trên thẻ.
      for (const t of FAST_STEPS.challenge ?? []) status(t);
      const r = challengeReply(await challengeState(deps.repo, userId), challengeAsk(message)!);
      out = { reply: r.reply, intent: 'financial_query', recommendation_cards: null, challenge: r.challenge, debug: { mode: 'fast', route: 'challenge', usedLlm: false } };
    } else if (routeKind === 'capture' || routeKind === 'tx_edit') {
      // Ghi / sửa / xoá khoản chi: code đọc câu và soạn thẻ xem trước; chỉ ghi khi người dùng bấm hoặc trả lời đồng ý.
      for (const t of FAST_STEPS[routeKind] ?? []) status(t);
      let plan: { reply: string; proposal: ChatResult['tx_change'] };
      if (routeKind === 'capture') plan = await planCapture(deps.repo, userId, ctx, message, deps.llm);
      else {
        const cmd = parseTxEditCommand(message, ctx);
        plan = cmd.ok ? await planTxEdit(deps.repo, userId, ctx, cmd.cmd) : { reply: cmd.reply, proposal: null };
      }
      out = {
        reply: plan.reply,
        intent: 'financial_query',
        recommendation_cards: null,
        tx_change: plan.proposal ?? null,
        debug: { mode: 'fast', route: routeKind, usedLlm: false },
      };
    } else if (asksCoins) {
      // "Mình có bao nhiêu xu?": đọc số dư xu (QC 01/12), trước đây bị coi là ngoài phạm vi
      status('Đang xem số xu của bạn…');
      const coins = await deps.repo.groups.coinBalance(userId);
      const inGroup = (await deps.repo.groups.getMembership(userId)) !== null;
      out = {
        reply:
          `Bạn đang có ${coins.toLocaleString('vi-VN')} xu. ` +
          (inGroup
            ? 'Xu có thêm mỗi ngày cả nhóm giữ được chuỗi chung; dùng xu mua đồ cho thú nuôi hoặc tặng bạn trong nhóm ở màn Chuỗi chung.'
            : 'Xu có được khi cùng bạn bè giữ chuỗi chung. Vào Cài đặt → Chuỗi chung để tạo hoặc tham gia nhóm nhé.'),
        intent: 'financial_query',
        recommendation_cards: null,
        debug: { mode: 'fast', route: 'coins', usedLlm: false },
      };
    } else if (simAsk) {
      status('Ví đang đọc câu hỏi…');
      status(simAsk === 'whatif' ? 'Đang mô phỏng khoản chi này tới cuối tháng…' : simAsk === 'scenario' ? 'Đang tính thử thay đổi này tới cuối tháng…' : 'Đang mô phỏng chi tiêu tới cuối tháng…');
      const s = await simReply(deps.repo, userId, simAsk, message);
      out = { reply: s.reply, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: simAsk, usedLlm: false } };
    } else if (fast) {
      // Đường nhanh vẫn báo vài bước như khi tra dữ liệu, để người dùng thấy Ví đang làm gì.
      for (const t of FAST_STEPS[fast.kind] ?? []) status(t);
      out = {
        reply: fast.reply,
        intent: fast.intent,
        recommendation_cards: fast.cards,
        budget_change: fast.budgetChange ?? null,
        split_draft: fast.splitDraft ? await withSuggestedPeople(deps.repo, userId, fast.splitDraft) : null,
        ...(fast.suggestions ? { suggestions: fast.suggestions } : {}),
        debug: { mode: 'fast', route: fast.kind, usedLlm: false },
      };
    } else if (useAgent) {
      const t0 = Date.now();
      const { toolSubset, ...agentOpts } = deps.agent!;
      const picked = toolSubset ? selectTools(message, session.history, availableTools(deps.ext)) : null;
      // Ghi lại bộ tool đã gửi: 'all' hoặc các nhóm (để so tỉ lệ lui về dự phòng giữa hai cách).
      const toolSet = picked?.groups ? picked.groups.join('+') || 'core' : 'all';
      try {
        // Điều người dùng nhờ Ví nhớ: agent đọc như dữ liệu (pipeline dự phòng không dùng)
        const notes = (await deps.repo.listMemoryNotes(userId)).map((x) => x.text);
        const a = await runAgent(deps.llm, { repo: deps.repo, userId, ctx, ext: deps.ext, llm: deps.llm, notes }, message, session.history, {
          ...agentOpts,
          ...(picked?.groups ? { tools: picked.tools } : {}),
          onEvent,
        });
        out = {
          reply: a.reply,
          intent: a.intent,
          recommendation_cards: a.cards,
          budget_change: a.budgetChange ?? null,
          tx_change: a.txChange ?? null,
          memory_change: a.memoryChange ?? null,
          // Agent vừa tra thử thách tuần: kèm thẻ để người dùng bấm nhận / đổi / bỏ qua ngay trong chat
          challenge: a.toolsUsed.includes('get_challenge') ? await challengeState(deps.repo, userId).then((c) => c.challenge, () => null) : null,
          debug: { mode: 'agent', toolsUsed: a.toolsUsed, steps: a.steps, usedLlm: true, toolSet, notes: notes.length, ms: Date.now() - t0 },
        };
      } catch (err) {
        if (!(err instanceof AgentFailure)) throw err;
        // Lệnh đổi ngân sách mà agent không xử lý được: gợi ý cách nói thay vì trả lời số liệu lạc đề.
        status('Đang trả lời bằng cách dự phòng…');
        const p: ChatResult =
          routeKind === 'budget_change'
            ? { reply: BUDGET_COMMAND_HINT, intent: 'financial_query', recommendation_cards: null, debug: { mode: 'fast', route: 'budget_change', usedLlm: false } }
            : await offline(OFFLINE_LLM);
        out = { ...p, debug: { ...p.debug, mode: 'agent_fallback', fallbackReason: err.reason, toolsUsed: err.toolsUsed, toolSet, ms: Date.now() - t0 } };
        fallbackDetail = logDetail(err.detail);
      }
    } else {
      status('Ví đang đọc câu hỏi…');
      status('Đang tra số liệu ngân sách…');
      out = await offline(deps.llm);
    }
  }

  // "Nếu giảm ngân sách … X% thì sao" đã trả lời theo nghĩa hạ hạn mức: thêm nút thử nghĩa "tiêu ít đi" (câu agent đã phát thì thôi)
  if (percentClarify?.hypothetical && (out.debug as { mode?: string }).mode !== 'agent' && !out.suggestions?.length && !out.budget_change) {
    out.reply = `${out.reply}${percentClarify.reply}`;
    out.suggestions = percentClarify.suggestions;
  }
  if (pendingNote && !out.tx_change && !out.tx_change_result && !out.budget_change && /\d\.\d{3}đ/.test(out.reply)) {
    out.reply = `${out.reply} ${pendingNote}`;
  }
  // Người dùng tự xưng chú/cô/bác: câu do code soạn gọi lại đúng như vậy (QC 01/12, AG-015). Câu của agent đã được dặn
  // trong prompt và có thể đã phát trực tiếp từng chữ, nên không sửa sau.
  if ((out.debug as { mode?: string }).mode !== 'agent') out.reply = withAddress(out.reply, addressOf(message) ?? addressFromHistory(session.history));
  if (out.budget_change) out.budget_change = sealProposal(proposalSecret(deps), userId, out.budget_change);
  if (out.tx_change) out.tx_change = sealTx(proposalSecret(deps), userId, out.tx_change);
  if (out.memory_change) out.memory_change = sealMemory(proposalSecret(deps), userId, out.memory_change);
  await deps.sessions.record(session, message, out.reply);
  const d = out.debug as { mode?: string; toolsUsed?: string[]; toolSet?: string; steps?: number; fallbackReason?: string; usedLlm?: boolean };
  deps.log?.info(
    {
      chat: {
        mode: d.mode ?? 'pipeline',
        route: (out.debug as { route?: string }).route ?? null,
        intent: out.intent,
        tools: d.toolsUsed ?? [],
        toolSet: d.toolSet ?? null,
        steps: d.steps ?? null,
        fallbackReason: d.fallbackReason ?? null,
        fallbackDetail: fallbackDetail ?? null,
        usedLlm: d.usedLlm ?? null,
        cards: out.recommendation_cards?.length ?? 0,
        budgetChange: out.budget_change ? 'proposed' : (out.budget_change_result?.status ?? null),
        txChange: out.tx_change ? `proposed_${out.tx_change.kind}` : (out.tx_change_result?.status ?? null),
        memoryChange: out.memory_change ? `proposed_${out.memory_change.kind}` : (out.memory_change_result?.status ?? null),
        turn: session.turns,
        provider: deps.llm.providerName,
        ms: Date.now() - started,
      },
    },
    'chat_turn',
  );
  return {
    reply: out.reply,
    turn_count: session.turns,
    max_turns: CHAT_MAX_TURNS,
    intent: out.intent,
    recommendation_cards: out.recommendation_cards,
    ...(voiceText ? { voice_text: voiceText } : {}),
    ...(out.budget_change ? { budget_change: out.budget_change } : {}),
    ...(out.budget_change_result ? { budget_change_result: out.budget_change_result } : {}),
    ...(out.tx_change ? { tx_change: out.tx_change } : {}),
    ...(out.tx_change_result ? { tx_change_result: out.tx_change_result } : {}),
    ...(out.memory_change ? { memory_change: out.memory_change } : {}),
    ...(out.memory_change_result ? { memory_change_result: out.memory_change_result } : {}),
    ...(out.challenge ? { challenge: out.challenge } : {}),
    ...(out.split_draft ? { split_draft: out.split_draft } : {}),
    ...(out.installment_draft ? { installment_draft: out.installment_draft } : {}),
    ...(out.bank_events ? { bank_events: out.bank_events } : {}),
    ...(out.suggestions?.length ? { suggestions: out.suggestions.slice(0, 3) } : {}),
    debug: out.debug,
  };
}

/** Chi tiết lỗi agent đủ để chẩn đoán, không kèm nội dung tin nhắn hay lỗi thô của provider. */
function logDetail(detail: unknown): unknown {
  if (typeof detail === 'string') return detail; // loại injection
  if (detail && typeof detail === 'object' && ('violation' in detail || 'unknown' in detail)) return detail;
  if (detail instanceof Error) return detail.name;
  return null;
}

async function runPipeline(llm: LlmGateway, ctx: FinanceContext, message: string, history: LlmMessage[]): Promise<ChatResult> {
  const intent = await classifyIntent(llm, message);
  if (intent.intent === 'out_of_scope') {
    return { reply: OUT_OF_SCOPE_REPLY, intent: intent.intent, recommendation_cards: null, debug: { mode: 'pipeline', intent } };
  }
  if (intent.intent === 'recommendation_query' && intent.intentType !== 'product' && mentionsMealPlan(message)) {
    const r = mealPlanReply(ctx, message);
    return { reply: r.reply, intent: intent.intent, recommendation_cards: r.cards.length > 0 ? r.cards : null, debug: { mode: 'pipeline', intent, route: 'meal_plan' } };
  }
  if (intent.intent === 'recommendation_query') {
    const r = recommendationReply(ctx, intent, message);
    return {
      reply: r.reply,
      intent: intent.intent,
      recommendation_cards: r.cards.length > 0 ? r.cards : null,
      debug: { mode: 'pipeline', intent, budget: r.budget },
    };
  }
  const a = await answerFinancial(llm, ctx, intent, message, history);
  return {
    reply: a.reply,
    intent: intent.intent,
    recommendation_cards: null,
    debug: { mode: 'pipeline', intent, usedLlm: a.usedLlm, guardBlocked: a.guardBlocked },
  };
}
