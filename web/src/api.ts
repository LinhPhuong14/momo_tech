import type {
  CreateInstallmentRequest,
  InstallmentView,
  SplitPeopleResponse,
  BankClassifyRequest,
  BankClassifyResponse,
  BankEventsResponse,
  BankEventView,
  BankSkipRequest,
  BankSyncResponse,
  MemoryChangeActionResponse,
  MemoryListResponse,
  ChallengeResponse,
  WeekPlanRequest,
  WeekPlanResponse,
  CreateGroupRequest,
  GroupReasonCode,
  GroupResponse,
  WrappedResponse,
  BudgetChangeActionResponse,
  TxChangeActionRequest,
  TxChangeActionResponse,
  TxChangeEdit,
  TxChangeUndoRequest,
  TxChangeUndoResponse,
  BudgetResponse,
  BudgetUpsertRequest,
  CategoryKey,
  ChatRequest,
  ChatResponse,
  CreateTransactionRequest,
  CreateTransactionResponse,
  DashboardResponse,
  ImportTransactionsResponse,
  ChangePasswordRequest,
  LoginRequest,
  MeResponse,
  PaidTodayResponse,
  LoginResponse,
  ReallocationSuggestResponse,
  RegisterRequest,
  SeedDemoResponse,
  StreakHistoryResponse,
  DailyReportsResponse,
  StreakTodayTip,
  StreakResponse,
  SuggestionsResponse,
  TransactionsResponse,
  UpdateTransactionRequest,
  BudgetProposalResponse,
  CategorizeResponse,
  InsightsResponse,
  ParseTransactionsResponse,
  SimulateSpendResponse,
  SpendSimRequest,
  SpendSimResponse,
  SimModel,
  ScenarioParseResponse,
  ScenarioExplainRequest,
  ScenarioExplainResponse,
  ReminderTone,
  SplitReminderResponse,
  BanksResponse,
  BankLinkStartRequest,
  BankLinkStartResponse,
  BankLinkConfirmRequest,
  LinkedBank,
  TransferSuggestRequest,
  TransferCheckRequest,
  TransferCheckResponse,
  TransferSuggestResponse,
  TransferCreateRequest,
  TransferCreateResponse,
  TransfersRecentResponse,
  TimelineSyncResponse,
  TimelineTickResponse,
  SplitsResponse,
  SplitParseResponse,
  SplitCreateRequest,
  SplitView,
  SplitIncomingRequest,
  SplitIncomingResponse,
} from '@app/shared';
import { demoResume, getSession, rememberDemo, saveSession } from './session';

/** confirm_large: đã xác nhận khoản lớn bất thường (sau 409 unusual_amount). */
export type TransactionExtra = Pick<CreateTransactionRequest, 'merchant' | 'date' | 'description' | 'suggested_category'> & { confirm_large?: boolean };

/** Prod: VITE_API_URL=https://<api>.onrender.com ; dev: rỗng → proxy /api của Vite. */
const BASE = import.meta.env.VITE_API_URL ?? '';

/** Lỗi 4xx có mã HTTP và lỗi theo từng ô (400) để form hiện đúng chỗ. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: Record<string, string> = {},
    /** Mã lỗi máy chủ (error.code), vd 'unusual_amount', 'import_duplicates'. */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** App đăng ký để xử lý 401 (xoá phiên, về /auth). /demo không đăng ký nên giữ hành vi cũ. */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

/** Lỗi mạng / timeout / 5xx: demo chuyển sang dữ liệu dựng sẵn. Lỗi 4xx thì không. */
export class NetworkError extends Error {}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 12_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const token = getSession()?.token;
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new NetworkError('Không kết nối được máy chủ');
  } finally {
    clearTimeout(timer);
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) onUnauthorized?.();
  if (res.status >= 500) throw new NetworkError(body?.error?.message ?? `Lỗi máy chủ ${res.status}`);
  if (!res.ok) throw new ApiRequestError(body?.error?.message ?? `Lỗi ${res.status}`, res.status, body?.error?.fields, body?.error?.code);
  return body as T;
}

/** persist = false: phiên riêng của tab (/demo); true: đăng nhập trong app (/auth). */
function keep(r: LoginResponse, persist: boolean, demo = false) {
  saveSession(r.token, r.user, persist, demo);
  // Bản thử mở từ /auth (lưu lâu): nhớ để lần sau mở lại đúng bản này. /demo (mỗi tab một bản mới) không ghi.
  if (persist) rememberDemo(r.token, r.user.id);
}

/**
 * Giọng đọc tiếng Việt ở máy chủ (POST /api/tts → mp3). null khi máy chủ chưa bật (501) hoặc lỗi: web lui về giọng của
 * trình duyệt. Nhớ trạng thái "chưa bật" để không gọi lại mỗi câu.
 */
let ttsDisabled = false;
/** Lỗi liên tiếp (5xx, mạng): sau 2 lần thì tạm ngưng gọi 2 phút, web dùng giọng trình duyệt hoặc chỉ hiện chữ. */
let ttsFails = 0;
let ttsPauseUntil = 0;
export const ttsKnownDisabled = () => ttsDisabled || Date.now() < ttsPauseUntil;
async function tts(text: string): Promise<Blob | null> {
  if (ttsKnownDisabled()) return null;
  const token = getSession()?.token;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(`${BASE}/api/tts`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ text }),
    });
    if (res.status === 501 || res.status === 404) ttsDisabled = true;
    if (!res.ok) {
      if (res.status >= 500 && ++ttsFails >= 2) ttsPauseUntil = Date.now() + 120_000;
      return null;
    }
    ttsFails = 0;
    return await res.blob();
  } catch {
    if (++ttsFails >= 2) ttsPauseUntil = Date.now() + 120_000;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

/**
 * Ghi tiền có Idempotency-Key (QC 30/11, TXN-DOUBLETAP): cùng nội dung gửi lúc lần trước chưa xong (bấm đúp, hai tab,
 * thử lại sau lỗi mạng) dùng lại đúng khoá nên máy chủ chỉ ghi một lần. Thành công hoặc bị từ chối thì bỏ khoá: lần ghi
 * cùng số tiền sau đó là một khoản mới thật.
 */
const pendingKeys = new Map<string, string>();
async function money<T>(path: string, body: unknown): Promise<T> {
  const sig = `${path}|${JSON.stringify(body)}`;
  const key = pendingKeys.get(sig) ?? (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  pendingKeys.set(sig, key);
  try {
    const r = await call<T>(path, { ...post(body), headers: { 'Idempotency-Key': key } });
    pendingKeys.delete(sig);
    return r;
  } catch (e) {
    // Lỗi mạng / máy chủ: giữ khoá để lần thử lại không ghi trùng; lỗi 4xx: bỏ khoá
    if (!(e instanceof NetworkError)) pendingKeys.delete(sig);
    throw e;
  }
}

export type ChatStreamEvent = { type: 'status'; text: string } | { type: 'delta'; text: string } | { type: 'reset' };

async function chatStream(
  message: string,
  session_id: string,
  onEvent: (e: ChatStreamEvent) => void,
  pending_proposal_id?: string,
  voice = false,
): Promise<ChatResponse> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  const token = getSession()?.token;
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/chat/stream`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ message, session_id, ...(pending_proposal_id ? { pending_proposal_id } : {}), ...(voice ? { voice } : {}) } satisfies ChatRequest),
    });
  } catch {
    clearTimeout(timer);
    throw new NetworkError('Không kết nối được máy chủ');
  }
  try {
    if (res.status === 401) onUnauthorized?.();
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      if (res.status >= 500) throw new NetworkError(body?.error?.message ?? `Lỗi máy chủ ${res.status}`);
      throw new ApiRequestError(body?.error?.message ?? `Lỗi ${res.status}`, res.status, body?.error?.fields, body?.error?.code);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (!event || data === undefined) continue;
        const payload = JSON.parse(data);
        if (event === 'done') return payload as ChatResponse;
        if (event === 'error') throw new NetworkError(payload.message ?? 'Lỗi hệ thống');
        if (event === 'status' || event === 'delta' || event === 'reset') onEvent(payload as ChatStreamEvent);
      }
    }
    throw new NetworkError('Kết nối bị ngắt khi đang trả lời');
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  async demoLogin(account: 'demo1' | 'demo2', persist = false) {
    const r = await call<LoginResponse>('/auth/demo-login', post({ account }));
    keep(r, persist, true);
    return r;
  },
  /** Bản sao riêng của seed cho mỗi phiên, để người sau vẫn chạy lại được cảnh A. */
  async demoClone(account: 'demo1' | 'demo2', persist = false) {
    // Mở từ /auth: dùng lại bản thử cũ của máy này nếu còn; /demo luôn lấy bản mới để chạy lại từ đầu
    const r = await call<LoginResponse>('/demo/clone', post({ account, resume: persist ? demoResume(account) : undefined }), 20_000);
    keep(r, persist, true);
    return r;
  },
  /** FLOW 1.2–1.3: phiên lưu localStorage (7 ngày). */
  async register(body: RegisterRequest) {
    const r = await call<LoginResponse>('/auth/register', post(body));
    keep(r, true);
    return r;
  },
  async login(body: LoginRequest) {
    const r = await call<LoginResponse>('/auth/login', post({ ...body, resume: demoResume() }), 20_000);
    keep(r, true);
    return r;
  },
  isLoggedIn: () => getSession() !== null,
  dashboard: (month?: string) => call<DashboardResponse>(`/dashboard${month ? `?month=${month}` : ''}`),
  budget: (month?: string) => call<BudgetResponse>(`/budget${month ? `?month=${month}` : ''}`),
  saveBudget: (req: BudgetUpsertRequest) => call<BudgetResponse>('/budget', post(req)),
  suggestions: (category: CategoryKey, budget: number) =>
    call<SuggestionsResponse>(`/suggestions?category=${encodeURIComponent(category)}&budget=${budget}`),
  streak: () => call<StreakResponse>('/streak'),
  streakHistory: (days = 30) => call<StreakHistoryResponse>(`/streak/history?days=${days}`),
  /** Lịch một tháng ngân sách (khoá tháng như DashboardResponse.month), kèm tháng trước / sau để chuyển. */
  streakMonth: (month: string) => call<StreakHistoryResponse>(`/streak/history?month=${encodeURIComponent(month)}`),
  streakTodayTip: () => call<StreakTodayTip>('/streak/today-tip'),
  dailyReports: (days = 30) => call<DailyReportsResponse>(`/reports/daily?days=${days}`),
  setStreakGoal: (daily_goal: number | null) =>
    call<StreakResponse>('/streak/goal', { method: 'PATCH', body: JSON.stringify({ daily_goal }) }),
  challenge: () => call<ChallengeResponse>('/challenge'),
  /** Thử thách tuần: mức từng ngày, báo cáo hôm qua, gợi ý vừa phần còn lại hôm nay. */
  week: (body: WeekPlanRequest = {}) => call<WeekPlanResponse>('/week', post(body)),
  challengeAction: (action: 'accept' | 'swap' | 'skip') => call<ChallengeResponse>(`/challenge/${action}`, { method: 'POST' }),
  wrapped: (month?: string) => call<WrappedResponse>(`/wrapped${month ? `?month=${month}` : ''}`),
  group: () => call<GroupResponse>('/groups/me'),
  createGroup: (body: CreateGroupRequest) => call<GroupResponse>('/groups', post(body)),
  joinGroup: (code: string) => call<GroupResponse>('/groups/join', post({ code })),
  updateGroup: (body: { cap?: number; share_amounts?: boolean; daily_cap?: number; name?: string }) =>
    call<GroupResponse>('/groups/me', { method: 'PATCH', body: JSON.stringify(body) }),
  leaveGroup: () => call<GroupResponse>('/groups/me', { method: 'DELETE' }),
  newInvite: () => call<GroupResponse>('/groups/invite', { method: 'POST' }),
  nudge: (to: string) => call<GroupResponse>('/groups/nudge', post({ to })),
  seenNudges: () => call<GroupResponse>('/groups/nudges/seen', { method: 'POST' }),
  requestException: (body: { date?: string; reason_code: GroupReasonCode; reason_text?: string }) => call<GroupResponse>('/groups/exceptions', post(body)),
  voteException: (id: string, approve: boolean) => call<GroupResponse>(`/groups/exceptions/${id}/vote`, post({ approve })),
  giftCoins: (to: string, amount: number) => call<GroupResponse>('/coins/gift', post({ to, amount })),
  buyPetItem: (item: string) => call<GroupResponse>('/groups/pet/buy', post({ item })),
  seedDemo: () => call<SeedDemoResponse>('/transactions/seed-demo', { method: 'POST' }),
  /** extra: tên nơi, ngày (từ đầu tháng này tới hôm nay), ghi chú (FLOW 2.2). */
  addTransaction: (amount: number, category: CategoryKey, extra: TransactionExtra = {}) =>
    money<CreateTransactionResponse>('/transactions', { amount, category, ...extra } satisfies CreateTransactionRequest & { confirm_large?: boolean }),
  /** Khoản từ ngân hàng liên kết (#14, bản thử): đồng bộ số dư, danh sách chưa phân loại, ghi vào mục chi hoặc bỏ qua. */
  bankSync: () => call<BankSyncResponse>('/bank/sync', { method: 'POST' }),
  bankEvents: (status: BankEventView['status'] = 'pending') => call<BankEventsResponse>(`/bank/events?status=${status}`),
  bankClassify: (id: string, items: BankClassifyRequest['items']) => money<BankClassifyResponse>(`/bank/events/${encodeURIComponent(id)}/classify`, { items } satisfies BankClassifyRequest),
  bankSkip: (id: string, reason: BankSkipRequest['reason']) =>
    call<{ event: BankEventView; pending_count: number }>(`/bank/events/${encodeURIComponent(id)}/skip`, post({ reason } satisfies BankSkipRequest)),
  me: () => call<MeResponse>('/me'),
  updateMe: (name: string) => call<MeResponse>('/me', { method: 'PATCH', body: JSON.stringify({ name }) }),
  /** Ngày lương 1..28: kỳ ngân sách bắt đầu từ ngày này. */
  updatePayday: (payday: number) => call<MeResponse>('/me', { method: 'PATCH', body: JSON.stringify({ payday }) }),
  /** "Tôi vừa nhận lương": bắt đầu kỳ ngân sách mới từ hôm nay. */
  paidToday: () => call<PaidTodayResponse>('/me/paid-today', { method: 'POST' }),
  /** Nhịp chi, dự báo cuối kỳ, một nhận định mỗi ngày (Tổng quan). */
  insights: () => call<InsightsResponse>('/insights'),
  /** Thử trước khi chi: chỉ tính, không ghi. */
  simulate: (amount: number, category: CategoryKey) => call<SimulateSpendResponse>('/simulate', post({ amount, category })),
  simulatePeriod: (planned: SpendSimRequest['planned'] = null, target: SpendSimRequest['target'] = 'current') =>
    call<SpendSimResponse>('/simulate/period', post({ planned, target })),
  simulateModel: (target: 'current' | 'next' = 'current') => call<SimModel>('/simulate/model', post({ target })),
  simulateParse: (text: string, target: 'current' | 'next') => call<ScenarioParseResponse>('/simulate/parse', post({ text, target }), 15_000),
  simulateExplain: (b: ScenarioExplainRequest) => call<ScenarioExplainResponse>('/simulate/explain', post(b)),
  banks: () => call<BanksResponse>('/banks'),
  bankLinkStart: (b: BankLinkStartRequest) => call<BankLinkStartResponse>('/banks/link/start', post(b)),
  bankLinkConfirm: (b: BankLinkConfirmRequest) => call<LinkedBank>('/banks/link/confirm', post(b)),
  bankUnlink: (id: string) => call<void>(`/banks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  transferSuggest: (b: TransferSuggestRequest) => call<TransferSuggestResponse>('/transfers/suggest', post(b)),
  transferCheck: (b: TransferCheckRequest) => call<TransferCheckResponse>('/transfers/check', post(b)),
  transfer: (b: TransferCreateRequest) => money<TransferCreateResponse>('/transfers', b),
  transfersRecent: () => call<TransfersRecentResponse>('/transfers/recent'),
  /** Tài khoản demo: bù giao dịch cho các ngày đã trôi qua theo nhịp chi của chính người dùng. */
  timelineSync: () => call<TimelineSyncResponse>('/timeline/sync', post({})),
  /** Tài khoản demo: một khoản chi "vừa xảy ra" lúc này. */
  timelineTick: () => call<TimelineTickResponse>('/timeline/tick', post({})),
  splits: () => call<SplitsResponse>('/splits'),
  /** Lưu lịch trả góp (bản nháp từ chat, #14). */
  installmentCreate: (b: CreateInstallmentRequest) => money<InstallmentView>('/installments', b),
  /** Người hay chia tiền cùng (#14): gợi ý tên khi tạo khoản chia. */
  splitPeople: () => call<SplitPeopleResponse>('/splits/people'),
  splitParse: (text: string) => call<SplitParseResponse>('/splits/parse', post({ text })),
  splitParseImage: (image: string) => call<SplitParseResponse>('/splits/parse-image', post({ image }), 30_000),
  splitCreate: (b: SplitCreateRequest) => money<SplitView>('/splits', b),
  splitMark: (id: string, memberId: string, paid: boolean) => call<SplitView>(`/splits/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}`, post({ paid })),
  splitDelete: (id: string) => call<void>(`/splits/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  splitIncoming: (b: SplitIncomingRequest) => call<SplitIncomingResponse>('/splits/incoming', post(b)),
  splitReminder: (id: string, memberId: string, tone: ReminderTone) =>
    call<SplitReminderResponse>(`/splits/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}/reminder`, post({ tone })),
  tts,
  categorize: (merchant: string, description: string) =>
    call<CategorizeResponse>(`/categorize?${new URLSearchParams({ ...(merchant ? { merchant } : {}), ...(description ? { description } : {}) })}`),
  /** Ghi chi bằng lời: chỉ đề xuất, lưu bằng addTransaction từng khoản. */
  parseTransactions: (text: string) => call<ParseTransactionsResponse>('/transactions/parse', post({ text }), 15_000),
  parseReceipt: (image: string) => call<ParseTransactionsResponse>('/transactions/parse-receipt', post({ image }), 30_000),
  budgetProposal: () => call<BudgetProposalResponse>('/budget/proposal'),
  changePassword: (body: ChangePasswordRequest) => call<void>('/me/password', post(body)),
  /** Xoá tài khoản và toàn bộ dữ liệu; cần mật khẩu hiện tại. */
  deleteMe: (password: string) => call<void>('/me', { method: 'DELETE', body: JSON.stringify({ password }) }),
  /** Lịch sử giao dịch của một tháng (mới nhất trước). */
  transactions: (month?: string) => call<TransactionsResponse>(`/transactions${month ? `?month=${month}` : ''}`),
  /** Chỉ khoản của tháng này; merchant/description = '' để xoá. Trả kèm cảnh báo như khi thêm. */
  /** version: bản đang sửa (TransactionView.version); khoản đã bị sửa ở nơi khác thì máy chủ trả 409 edit_conflict. */
  updateTransaction: (id: string, body: UpdateTransactionRequest & { version?: string }) =>
    call<CreateTransactionResponse>(`/transactions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTransaction: (id: string) => call<void>(`/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** FLOW 1.4 bước 3A: gửi nguyên nội dung file, server đọc lại bằng cùng hàm với bản xem trước. */
  /** duplicates: lựa chọn khi máy chủ báo 409 import_duplicates (bỏ qua dòng đã có / vẫn nhập tất cả). */
  importTransactions: (csv: string, duplicates?: 'skip' | 'keep') =>
    call<ImportTransactionsResponse>(
      `/transactions/import${duplicates ? `?duplicates=${duplicates}` : ''}`,
      { method: 'POST', body: csv, headers: { 'content-type': 'text/csv' } },
      30_000,
    ),
  suggest: (exceeded_category: CategoryKey) =>
    call<ReallocationSuggestResponse>('/reallocation/suggest', post({ exceeded_category })),
  apply: (from_category: CategoryKey, to_category: CategoryKey, transfer_amount: number) =>
    money<{ ok: true; reallocation?: { id: string } }>('/reallocation/apply', { from_category, to_category, transfer_amount }),
  undoReallocation: (id: string) => money<{ ok: true }>('/reallocation/undo', { id }),
  dismiss: (category: CategoryKey) => call<{ ok: true }>('/reallocation/dismiss', post({ category })),
  reset: () => call<{ ok: true }>('/demo/reset', { method: 'POST' }),
  chat: (message: string, session_id: string, pending_proposal_id?: string, voice = false) =>
    call<ChatResponse>('/chat', post({ message, session_id, ...(pending_proposal_id ? { pending_proposal_id } : {}), ...(voice ? { voice } : {}) } satisfies ChatRequest), 20_000),
  /** Bảng xem trước đổi ngân sách trong chat. 410: hết hạn / đã thay; 409: hạn mức đã đổi ở nơi khác. */
  budgetChange: (action: 'confirm' | 'cancel', session_id: string, proposal_id: string) =>
    call<BudgetChangeActionResponse>(`/chat/budget-change/${action}`, post({ session_id, proposal_id })),
  /**
   * Thẻ khoản chi trong chat (ghi / sửa / xoá). Mã đề xuất chỉ ghi được một lần nên bấm đúp hay thử lại không ghi trùng.
   * 410: hết hạn; 409: đã lưu rồi, khoản đã đổi ở nơi khác hoặc đã sang kỳ mới; 400: bỏ hết các dòng.
   */
  txChange: (action: 'confirm' | 'cancel', session_id: string, proposal_id: string, edits?: TxChangeEdit[]) =>
    call<TxChangeActionResponse>(`/chat/tx-change/${action}`, post({ session_id, proposal_id, ...(edits?.length ? { edits } : {}) } satisfies TxChangeActionRequest)),
  /** Nút "Hoàn tác" trên thẻ khoản chi vừa lưu. 410: quá 30 phút; 409: đã hoàn tác rồi, khoản đã đổi ở nơi khác hoặc đã sang kỳ mới. */
  txUndo: (session_id: string, undo_id: string) => call<TxChangeUndoResponse>('/chat/tx-change/undo', post({ session_id, undo_id } satisfies TxChangeUndoRequest)),
  /** Thẻ ghi nhớ trong chat ("nhớ giúp mình…", "quên chuyện…"). 410: hết hạn; 409: đã nhớ / đã quên rồi, hoặc đã đủ số ghi nhớ. */
  memoryChange: (action: 'confirm' | 'cancel', session_id: string, proposal_id: string) =>
    call<MemoryChangeActionResponse>(`/chat/memory/${action}`, post({ session_id, proposal_id })),
  /** Ví ghi nhớ ở Cài đặt: xem và xoá (thêm chỉ qua thẻ trong chat). */
  memoryNotes: () => call<MemoryListResponse>('/memory'),
  deleteMemoryNote: (id: string) => call<void>(`/memory/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Bản stream (SSE): caption tiến trình và câu trả lời theo từng câu; trả về ChatResponse cuối (bản chuẩn). */
  chatStream: (message: string, session_id: string, onEvent: (e: ChatStreamEvent) => void, pending_proposal_id?: string, voice = false) =>
    chatStream(message, session_id, onEvent, pending_proposal_id, voice),
};
