import { useEffect, useRef, useState } from 'react';
import {
  CHAT_MAX_TURNS,
  QUICK_REPLIES,
  type BudgetAlert,
  type BudgetChangeProposal,
  type CategoryKey,
  type ChatResponse,
  type GroupReasonCode,
  type MemoryChangeProposal,
  type Mood,
  type RecommendationCard,
  type TxChangeEdit,
  type SplitDraft,
  type InstallmentDraft,
  type BankEventView,
  type TxChangeProposal,
  type WeeklyChallenge,
  voiceCommand,
} from '@app/shared';
import { api, ApiRequestError } from '../api';
import { BudgetChangeCard, type ProposalState } from '../components/BudgetChangeCard';
import { ChallengeChatCard } from '../components/ChallengeCard';
import { RecCarousel } from '../components/RecCards';
import { MemoryChangeCard } from '../components/MemoryChangeCard';
import { SplitDraftCard } from '../components/SplitDraftCard';
import { InstallmentDraftCard } from '../components/InstallmentDraftCard';
import { ChatBankCards } from './BankInbox';
import { TxChangeCard } from '../components/TxChangeCard';
import { Vi } from '../components/Vi';
import { Icon } from '../components/Icon';
import { ViAvatar, type VoiceState } from '../components/ViAvatar';
import { VoiceOrb } from '../components/VoiceOrb';
import { useBargeIn } from '../voice/useBargeIn';
import { useListen, useSpeak, type SpeechStream } from '../voice/useSpeech';
import { navigate, useLocation } from '../router';

const MODE_KEY = 'vi.chat.mode';
/** Thời gian tối thiểu mỗi bước xử lý được hiện (ms). */
const STEP_MIN_MS = 320;
const VOICE_KEY = 'vi.chat.voice';

interface Msg {
  role: 'user' | 'bot';
  text: string;
  cards?: RecommendationCard[] | null;
  failed?: string; // tin user gửi lỗi → nút thử lại
  /** Các bước xử lý (caption khi trợ lý tra số liệu), như phiên chat có tool. */
  steps?: string[];
  /** Đang nhận câu trả lời (stream). */
  live?: boolean;
  /** Tin mới trong phiên này: chữ hiện dần như đang gõ. Lời chào và lịch sử thì hiện ngay. */
  typed?: boolean;
  /** Lúc gửi và tổng thời gian xử lý (để hiện "Đã tra N bước · X giây"). */
  startedAt?: number;
  elapsedMs?: number;
  /** Đề xuất đổi ngân sách kèm theo câu trả lời: chờ người dùng xác nhận. */
  proposal?: BudgetChangeProposal | null;
  proposalState?: ProposalState;
  proposalNote?: string | null;
  /** Thẻ ghi / sửa / xoá khoản chi kèm theo câu trả lời: chờ người dùng bấm Lưu. */
  tx?: TxChangeProposal | null;
  txState?: ProposalState;
  txNote?: string | null;
  /** Cảnh báo sau khi lưu (chạm 90% / vượt). */
  txAlerts?: BudgetAlert[];
  /** Mã hoàn tác của thẻ vừa lưu (30 phút); 'busy' khi đang hoàn tác, 'done' khi đã hoàn tác. */
  txUndo?: string | null;
  txUndoState?: 'busy' | 'done';
  /** Thẻ ghi nhớ ("nhớ giúp mình…", "quên chuyện…"): chờ người dùng bấm Lưu / Xoá. */
  memo?: MemoryChangeProposal | null;
  memoState?: ProposalState;
  memoNote?: string | null;
  /** Thẻ thử thách tuần: bấm nhận / đổi / bỏ qua ngay trong chat. */
  challenge?: WeeklyChallenge | null;
  /** Bản nháp chia tiền nhóm: mở màn Chia tiền nhóm điền sẵn. */
  split?: SplitDraft | null;
  /** Bản nháp trả góp: thẻ có nút Lưu (QC vòng 6 W1). */
  installment?: InstallmentDraft | null;
  /** Khoản ngân hàng chưa phân loại trả về trong chat (QC vòng 6 W2). */
  bank?: BankEventView[] | null;
  /** Câu hỏi tiếp theo gợi ý: nút dưới tin trả lời mới nhất, bấm là gửi. */
  suggestions?: string[];
}

const isOpen = (m: Msg) => !!m.proposal && (m.proposalState === 'pending' || m.proposalState === 'applying');
const isTxOpen = (m: Msg) => !!m.tx && (m.txState === 'pending' || m.txState === 'applying');
/** Câu nói kiểu "sửa thành 40k" khi thẻ đang chờ: thẻ mới thay thẻ cũ tại chỗ, thẻ cũ không hiện nữa (QC trợ lý 02/12, P0 #7). */
const TX_REPLACED = 'Đã thay bằng thẻ mới bên dưới';
const isMemoOpen = (m: Msg) => !!m.memo && (m.memoState === 'pending' || m.memoState === 'applying');

/** Cập nhật các thẻ đề xuất theo câu trả lời mới: đã xác nhận/huỷ bằng lời, hoặc bị thay bằng đề xuất mới. */
function settleProposals(ms: Msg[], r: ChatResponse): Msg[] {
  const res = r.budget_change_result;
  const tx = r.tx_change_result;
  const memo = r.memory_change_result;
  return ms.map((m) => {
    if (isMemoOpen(m)) {
      if (memo && m.memo!.id === memo.proposal_id) m = { ...m, memoState: memo.status, memoNote: memo.status === 'expired' ? r.reply : null };
      else if (r.memory_change && m.memo!.id !== r.memory_change.id) m = { ...m, memoState: 'expired', memoNote: 'Đã thay bằng thẻ mới bên dưới' };
    }
    if (isOpen(m)) {
      if (res && m.proposal!.id === res.proposal_id) m = { ...m, proposalState: res.status, proposalNote: res.status === 'expired' ? r.reply : null };
      else if (r.budget_change && m.proposal!.id !== r.budget_change.id) m = { ...m, proposalState: 'expired', proposalNote: 'Đã thay bằng đề xuất mới bên dưới' };
    }
    if (isTxOpen(m)) {
      if (tx && m.tx!.id === tx.proposal_id) m = { ...m, txState: tx.status, txNote: tx.status === 'expired' ? r.reply : null, txAlerts: tx.alerts, txUndo: tx.undo_id ?? null };
      else if (r.tx_change && m.tx!.id !== r.tx_change.id) m = { ...m, txState: 'expired', txNote: TX_REPLACED };
    }
    return m;
  });
}

const GREETING = 'Chào bạn, mình là Ví! Mình xem giúp ngân sách, dự báo cuối tháng và gợi ý chỗ chi vừa túi tiền. Bạn cứ hỏi nhé!';

interface Props {
  /** Mặc định gọi API thật; demo truyền client có dự phòng. */
  send?: (message: string, sessionId: string, pendingProposalId?: string) => Promise<ChatResponse>;
  /** Nét mặt của Ví ở đầu khung chat (theo ngân sách hiện tại). */
  mood?: Mood;
  /** true: lấp đầy khung cha (demo); false: chiếm cả màn hình (route /chat). */
  embedded?: boolean;
  /** Câu hỏi gửi sẵn một lần khi mở (bảng trượt từ Thử thách tuần). */
  ask?: string;
  /** Sau khi một thay đổi ngân sách hay khoản chi được áp dụng (tải lại Tổng quan). */
  onBudgetChanged?: () => void;
  /** Mở màn gợi ý bù cho danh mục vừa vượt sau khi lưu khoản chi từ chat; không truyền thì ẩn nút. */
  onSuggest?: (category: CategoryKey) => void;
  /** Mở màn Chia tiền nhóm điền sẵn bản nháp; không truyền (demo) thì thẻ chỉ hiện số. */
  onOpenSplit?: (draft: SplitDraft) => void;
}

/** T34: màn chat (US-06). */
export function ChatPage({ send, mood = 'calm', embedded = false, onBudgetChanged, onSuggest, ask, onOpenSplit }: Props) {
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const [msgs, setMsgs] = useState<Msg[]>([{ role: 'bot', text: GREETING }]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);
  const full = turns >= CHAT_MAX_TURNS;
  // Chế độ avatar (Ví cỡ lớn, nói chuyện bằng giọng) và đọc câu trả lời; nhớ lựa chọn trên máy này.
  const [avatar, setAvatar] = useState(() => !send && localStorage.getItem(MODE_KEY) === 'avatar');
  const [readAloud, setReadAloud] = useState(() => localStorage.getItem(VOICE_KEY) === 'on');
  const [heard, setHeard] = useState('');
  const [micHelp, setMicHelp] = useState(false);
  const { speak, stream: speakStream, cancel, speaking, speakingId, supported: canSpeakVi, notice: voiceNotice, clearNotice } = useSpeak();
  const avatarRef = useRef(avatar);
  avatarRef.current = avatar;
  // Câu vừa nghe ở chế độ chat: hiện trong ô nhập và đếm ngược trước khi gửi, để kịp sửa chữ nghe sai (QC trợ lý 02/12)
  const [voiceDraft, setVoiceDraft] = useState<{ text: string; left: number } | null>(null);
  const listen = useListen({
    onInterim: (t) => {
      setVoiceDraft(null);
      if (avatarRef.current) setHeard(t);
      else setInput(t);
    },
    onFinal: (t) => {
      setHeard(t);
      const cmd = voiceCommand(t);
      if (cmd === 'stop') {
        // "dừng": bỏ câu vừa nói, không gửi, không đọc tiếp
        cancel();
        setInput('');
        setHeard('');
        setVoiceDraft(null);
        return;
      }
      if (cmd === 'repeat') {
        setInput('');
        setVoiceDraft(null);
        const last = [...msgsRef.current].reverse().find((m) => m.role === 'bot' && m.text);
        if (last) speak(last.text, afterSpeak);
        return;
      }
      if (avatarRef.current) {
        void submit(t, false, true); // câu từ micro: máy chủ phân loại ý định và nhận sản phẩm từ bản ghi giọng nói
        return;
      }
      setInput(t);
      setVoiceDraft({ text: t, left: VOICE_SEND_DELAY });
    },
  });
  const fullRef = useRef(full);
  fullRef.current = full;
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  useEffect(() => {
    if (!voiceDraft) return;
    if (voiceDraft.left <= 0) {
      setVoiceDraft(null);
      void submit(voiceDraft.text, false, true);
      return;
    }
    const id = setTimeout(() => setVoiceDraft((d) => (d ? { ...d, left: d.left - 1 } : d)), 1000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceDraft]);
  // Nói chen: Ví đang đọc mà người dùng cất tiếng thì dừng đọc và nghe ngay, như hai người nói chuyện.
  useBargeIn(speaking && (avatar || readAloud) && listen.supported && !full, () => {
    cancel();
    setHeard('');
    listen.start();
  });
  /** Chế độ avatar: Ví nói xong thì tự nghe tiếp để hội thoại liền mạch (im lặng thì micro tự tắt). */
  const afterSpeak = () => {
    if (avatarRef.current && !fullRef.current) {
      setHeard('');
      listen.start();
    }
  };
  useEffect(() => localStorage.setItem(MODE_KEY, avatar ? 'avatar' : 'chat'), [avatar]);
  useEffect(() => localStorage.setItem(VOICE_KEY, readAloud ? 'on' : 'off'), [readAloud]);
  const lastBot = [...msgs].reverse().find((m) => m.role === 'bot');
  const voiceState: VoiceState = listen.listening ? 'listening' : busy ? 'thinking' : speaking ? 'speaking' : 'idle';

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, busy]);
  // Chữ hiện dần và thẻ xác nhận hiện sau lần cuộn ở trên, nên nội dung còn dài thêm: nếu người dùng đang ở đáy thì bám đáy
  // tiếp, để nút Xác nhận không nằm khuất sau dải gợi ý (QC 01/12, P0 ở 390x844). Người dùng cuộn lên đọc thì không kéo xuống.
  const mainRef = useRef<HTMLElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const onScroll = () => {
      atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    };
    const mo = new MutationObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    el.addEventListener('scroll', onScroll, { passive: true });
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      mo.disconnect();
    };
  }, [avatar]);

  /** FLOW 5.8: phiên mới = session_id mới, xoá hội thoại (giữ lời chào), đếm lại từ 0. */
  function restart() {
    setSessionId(crypto.randomUUID());
    setMsgs([{ role: 'bot', text: GREETING }]);
    setTurns(0);
    setInput('');
  }

  // Mở từ nút hỏi sẵn (vd Thử thách tuần: /chat?q=...): gửi câu hỏi một lần rồi bỏ ?q khỏi địa chỉ,
  // để tải lại trang hay bấm Quay lại không gửi lại (Linh góp ý 02/12).
  // Mở trong bảng trượt (prop `ask`, vd thẻ "Làm sao để đạt streak hôm nay"): gửi `ask` một lần, không đụng địa chỉ.
  const { query } = useLocation();
  const fromUrl = ask ? null : query.get('q');
  const asked = ask ?? fromUrl;
  const askedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!asked || askedRef.current === asked) return;
    askedRef.current = asked;
    if (fromUrl) navigate('/chat', { replace: true });
    void submit(asked.slice(0, 500));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  async function submit(text: string, retry = false, fromMic = false) {
    const t = text.trim();
    if (!t || busy || full) return;
    setInput('');
    // Đề xuất còn mở ở tin trả lời cuối: gửi kèm để "đồng ý"/"thôi" xác nhận hoặc huỷ đúng nó.
    const lastReply = [...msgs].reverse().find((x) => x.role === 'bot' && !x.failed);
    const pendingId =
      lastReply && lastReply.proposalState === 'pending'
        ? lastReply.proposal?.id
        : lastReply && lastReply.txState === 'pending'
          ? lastReply.tx?.id
          : lastReply && lastReply.memoState === 'pending'
            ? lastReply.memo?.id
            : undefined;
    setMsgs((m) => (retry ? m.filter((x) => x.failed !== t) : m).concat({ role: 'user', text: t }));
    setBusy(true);
    // Tin trả lời đang dựng (stream): cập nhật tin cuối cùng của bot.
    const patchLive = (f: (m: Msg) => Msg) =>
      setMsgs((ms) => {
        const i = ms.length - 1;
        return i >= 0 && ms[i]!.live ? [...ms.slice(0, i), f(ms[i]!)] : ms;
      });
    try {
      let r: ChatResponse;
      const voiceOn = avatarRef.current || readAloud;
      const proposal = (r: ChatResponse): Partial<Msg> => ({
        ...(r.budget_change ? { proposal: r.budget_change, proposalState: 'pending' as const, proposalNote: null } : {}),
        ...(r.tx_change ? { tx: r.tx_change, txState: 'pending' as const, txNote: null } : {}),
        ...(r.memory_change ? { memo: r.memory_change, memoState: 'pending' as const, memoNote: null } : {}),
        ...(r.challenge ? { challenge: r.challenge } : {}),
        ...(r.split_draft ? { split: r.split_draft } : {}),
        ...(r.installment_draft ? { installment: r.installment_draft } : {}),
        ...(r.bank_events?.length ? { bank: r.bank_events } : {}),
        ...(r.suggestions?.length ? { suggestions: r.suggestions } : {}),
      });
      if (send) {
        r = await send(t, sessionId, pendingId);
        setMsgs((m) => settleProposals([...m, { role: 'bot', text: r.reply, cards: r.recommendation_cards, typed: true, ...proposal(r) }], r));
        if (voiceOn) speak(r.reply, afterSpeak);
      } else {
        setMsgs((m) => [...m, { role: 'bot', text: '', steps: [], live: true, typed: true, startedAt: Date.now() }]);
        // Mỗi bước hiện ít nhất STEP_MIN_MS để kịp đọc (đường nhanh trả lời trong vài ms vẫn thấy Ví làm gì).
        const queue: string[] = [];
        let timer: number | null = null;
        let lastShown = 0;
        const pump = () => {
          if (queue.length === 0) {
            timer = null;
            return;
          }
          timer = window.setTimeout(() => {
            const next = queue.shift()!;
            lastShown = performance.now();
            patchLive((m) => ({ ...m, steps: [...(m.steps ?? []), next] }));
            pump();
          }, Math.max(0, lastShown + STEP_MIN_MS - performance.now()));
        };
        const pushStep = (text: string) => {
          queue.push(text);
          if (timer === null) pump();
        };
        const drained = () =>
          new Promise<void>((resolve) => {
            const check = () => (queue.length === 0 && timer === null ? window.setTimeout(resolve, lastShown ? Math.max(0, lastShown + STEP_MIN_MS - performance.now()) : 0) : window.setTimeout(check, 40));
            check();
          });
        // Đọc theo luồng: câu nào về (đã qua kiểm số ở máy chủ) là đọc câu đó, không đợi hết câu trả lời.
        let voice: SpeechStream | null = voiceOn ? speakStream() : null;
        let spoken = '';
        try {
          r = await api.chatStream(
            t,
            sessionId,
            (e) => {
              if (e.type === 'status') pushStep(e.text);
              else if (e.type === 'delta') {
                patchLive((m) => ({ ...m, text: m.text + e.text }));
                voice?.push(e.text);
                spoken += e.text;
              } else {
                patchLive((m) => ({ ...m, text: '' }));
                if (voice) {
                  cancel(); // phần đã đọc bị máy chủ rút lại: dừng và đọc lại từ câu trả lời cuối
                  voice = speakStream();
                }
                spoken = '';
              }
            },
            pendingId,
            fromMic,
          );
        } catch (err) {
          setMsgs((ms) => ms.filter((m) => !m.live));
          if (voice) cancel();
          throw err;
        }
        await drained();
        patchLive((m) => ({ ...m, text: r.reply, cards: r.recommendation_cards, ...proposal(r), live: false, elapsedMs: m.startedAt ? Date.now() - m.startedAt : undefined }));
        setMsgs((ms) => settleProposals(ms, r));
        if (voice) {
          // Câu trả lời cuối khác phần đã stream (trả lời nhanh không stream, hoặc bị thay): đọc câu cuối.
          if (spoken.trim() && spoken.trim() === r.reply.trim()) voice.end(afterSpeak);
          else speak(r.reply, afterSpeak);
        }
      }
      if (r.budget_change_result?.status === 'applied' || r.tx_change_result?.status === 'applied') onBudgetChanged?.();
      setTurns(r.intent === 'limit_reached' ? CHAT_MAX_TURNS : r.turn_count);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'bot', text: `Chưa gửi được: ${(e as Error).message}.`, failed: t }]);
    } finally {
      setBusy(false);
    }
  }

  const patchProposal = (id: string, patch: Partial<Msg>) =>
    setMsgs((ms) => ms.map((m) => (m.proposal?.id === id ? { ...m, ...patch } : m)));

  /** Nút trên thẻ đề xuất: chỉ khi người dùng bấm thì API mới ghi. */
  async function actOnProposal(p: BudgetChangeProposal, action: 'confirm' | 'cancel') {
    patchProposal(p.id, { proposalState: 'applying', proposalNote: null });
    try {
      const r = await api.budgetChange(action, sessionId, p.id);
      patchProposal(p.id, { proposalState: r.status });
      setMsgs((m) => [...m, { role: 'bot', text: r.reply }]);
      if (r.status === 'applied') onBudgetChanged?.();
      if (avatarRef.current || readAloud) speak(r.reply, afterSpeak);
    } catch (e) {
      if (e instanceof ApiRequestError && (e.status === 409 || e.status === 410)) {
        patchProposal(p.id, { proposalState: 'expired', proposalNote: e.message });
      } else {
        patchProposal(p.id, { proposalState: 'pending' });
        setMsgs((m) => [...m, { role: 'bot', text: `Chưa áp dụng được: ${(e as Error).message}. Bạn thử bấm lại nhé.` }]);
      }
    }
  }

  const patchTx = (id: string, patch: Partial<Msg>) => setMsgs((ms) => ms.map((m) => (m.tx?.id === id ? { ...m, ...patch } : m)));

  /** Nút trên thẻ khoản chi: chỉ khi người dùng bấm thì API mới ghi (kèm đổi danh mục / bỏ dòng trên thẻ). */
  async function actOnTx(p: TxChangeProposal, action: 'confirm' | 'cancel', edits: TxChangeEdit[] = [], exception?: GroupReasonCode) {
    patchTx(p.id, { txState: 'applying', txNote: null });
    // Gửi nhóm xin miễn trước khi lưu, như sheet thêm khoản chi; gửi không được thì chưa lưu để người dùng quyết lại.
    if (exception) {
      try {
        await api.requestException({ reason_code: exception });
      } catch (e) {
        patchTx(p.id, { txState: 'pending' });
        setMsgs((m) => [...m, { role: 'bot', text: `Chưa gửi được yêu cầu miễn cho nhóm: ${(e as Error).message}. Bạn bỏ chọn xin miễn rồi bấm Lưu, hoặc thử lại nhé.` }]);
        return;
      }
    }
    try {
      const r = await api.txChange(action, sessionId, p.id, action === 'confirm' ? edits : undefined);
      patchTx(p.id, { txState: r.status, txAlerts: r.alerts, txUndo: r.undo_id ?? null });
      setMsgs((m) => [...m, { role: 'bot', text: r.reply }]);
      if (r.status === 'applied') onBudgetChanged?.();
      if (avatarRef.current || readAloud) speak(r.reply, afterSpeak);
    } catch (e) {
      if (e instanceof ApiRequestError && (e.status === 409 || e.status === 410)) {
        patchTx(p.id, { txState: 'expired', txNote: e.message });
      } else {
        patchTx(p.id, { txState: 'pending' });
        setMsgs((m) => [...m, { role: 'bot', text: `Chưa lưu được: ${(e as Error).message}. Bạn thử bấm lại nhé.` }]);
      }
    }
  }

  /** Nút "Hoàn tác" trên thẻ đã lưu: API đảo ngược đúng thay đổi đó (một lần, trong 30 phút). */
  async function undoTx(p: TxChangeProposal, undoId: string) {
    patchTx(p.id, { txUndoState: 'busy' });
    try {
      const r = await api.txUndo(sessionId, undoId);
      patchTx(p.id, { txUndoState: 'done', txAlerts: r.alerts });
      setMsgs((m) => [...m, { role: 'bot', text: r.reply }]);
      onBudgetChanged?.();
      if (avatarRef.current || readAloud) speak(r.reply, afterSpeak);
    } catch (e) {
      // Hết hạn hoặc không còn hoàn tác được: ẩn nút, nói lý do; lỗi mạng thì giữ nút để bấm lại.
      const final = e instanceof ApiRequestError && (e.status === 409 || e.status === 410);
      patchTx(p.id, { txUndoState: undefined, ...(final ? { txUndo: null } : {}) });
      setMsgs((m) => [...m, { role: 'bot', text: final ? (e as Error).message : `Chưa hoàn tác được: ${(e as Error).message}. Bạn thử bấm lại nhé.` }]);
    }
  }

  const patchMemo = (id: string, patch: Partial<Msg>) => setMsgs((ms) => ms.map((m) => (m.memo?.id === id ? { ...m, ...patch } : m)));

  /** Nút trên thẻ ghi nhớ: chỉ khi người dùng bấm thì API mới lưu hoặc xoá. */
  async function actOnMemo(p: MemoryChangeProposal, action: 'confirm' | 'cancel') {
    patchMemo(p.id, { memoState: 'applying', memoNote: null });
    try {
      const r = await api.memoryChange(action, sessionId, p.id);
      patchMemo(p.id, { memoState: r.status });
      setMsgs((m) => [...m, { role: 'bot', text: r.reply }]);
      if (avatarRef.current || readAloud) speak(r.reply, afterSpeak);
    } catch (e) {
      if (e instanceof ApiRequestError && (e.status === 409 || e.status === 410)) {
        patchMemo(p.id, { memoState: 'expired', memoNote: e.message });
      } else {
        patchMemo(p.id, { memoState: 'pending' });
        setMsgs((m) => [...m, { role: 'bot', text: `Chưa lưu được: ${(e as Error).message}. Bạn thử bấm lại nhé.` }]);
      }
    }
  }

  const memoCard = (m: Msg) =>
    m.memo ? (
      <MemoryChangeCard
        proposal={m.memo}
        state={m.memoState ?? 'pending'}
        note={m.memoNote}
        canReply={m === lastBot}
        onConfirm={() => void actOnMemo(m.memo!, 'confirm')}
        onCancel={() => void actOnMemo(m.memo!, 'cancel')}
      />
    ) : null;

  const txCard = (m: Msg) =>
    m.tx && !(m.txState === 'expired' && m.txNote === TX_REPLACED) ? (
      <TxChangeCard
        proposal={m.tx}
        state={m.txState ?? 'pending'}
        note={m.txNote}
        alerts={m.txAlerts}
        canReply={m === lastBot}
        onConfirm={(edits, exception) => void actOnTx(m.tx!, 'confirm', edits, exception)}
        onCancel={() => void actOnTx(m.tx!, 'cancel')}
        onSuggest={onSuggest}
        onUndo={m.txUndo ? () => void undoTx(m.tx!, m.txUndo!) : undefined}
        undo={m.txUndoState ?? null}
      />
    ) : null;

  const challengeCard = (m: Msg) => (m.challenge ? <ChallengeChatCard challenge={m.challenge} onChanged={onBudgetChanged} /> : null);
  const installmentCard = (m: Msg) => (m.installment ? <InstallmentDraftCard draft={m.installment} /> : null);
  // Thẻ dùng useApp bên trong nên chỉ dựng khi có khoản (bản /demo không có AppShell và không nhận bank_events)
  const bankCards = (m: Msg) =>
    m.bank?.length ? <ChatBankCards events={m.bank} onResolved={(id) => setMsgs((ms) => ms.map((x) => (x === m ? { ...x, bank: x.bank!.filter((b) => b.id !== id) } : x)))} /> : null;
  const splitCard = (m: Msg) => (m.split ? <SplitDraftCard draft={m.split} onOpen={onOpenSplit ? (d) => onOpenSplit(d) : undefined} /> : null);

  const proposalCard = (m: Msg) =>
    m.proposal ? (
      <BudgetChangeCard
        proposal={m.proposal}
        state={m.proposalState ?? 'pending'}
        note={m.proposalNote}
        canReply={m === lastBot}
        onConfirm={() => void actOnProposal(m.proposal!, 'confirm')}
        onCancel={() => void actOnProposal(m.proposal!, 'cancel')}
      />
    ) : null;

  return (
    <div className={`${embedded ? 'h-full' : 'h-screen-safe mx-auto max-w-md bg-canvas'} flex flex-col`}>
      <header className="flex items-center gap-3 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <Vi mood={mood} size={40} labelled={false} activity={!avatar && speaking ? 'speaking' : null} />
        <div className="min-w-0 flex-1">
          <h1 className="text-[18px] font-semibold tracking-[-0.01em] text-heading">Trợ lý Ví</h1>
          <p className="num text-[12px] text-body">
            {turns}/{CHAT_MAX_TURNS} tin nhắn
          </p>
        </div>
        {!avatar && canSpeakVi && (
          <button
            onClick={() => {
              if (readAloud) cancel();
              setReadAloud((v) => !v);
            }}
            aria-pressed={readAloud}
            aria-label={readAloud ? 'Tắt đọc câu trả lời' : 'Đọc câu trả lời'}
            className={`press grid h-10 w-10 place-items-center rounded-full ${readAloud ? 'bg-blush text-primary' : 'text-body hover:bg-well'}`}
          >
            <Icon name={readAloud ? 'volume' : 'volume-off'} size={20} />
          </button>
        )}
        {!send && (
          <button
            onClick={() => {
              cancel();
              listen.stop();
              setAvatar((v) => !v);
            }}
            aria-pressed={avatar}
            className={`press inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-[13px] font-bold ${avatar ? 'bg-primary text-white hover:bg-accent' : 'bg-blush text-primary hover:bg-primary hover:text-white'}`}
          >
            <Icon name={avatar ? 'chat' : 'mic'} size={16} duo={false} /> {avatar ? 'Chat' : 'Nói với Ví'}
          </button>
        )}
      </header>
      {voiceNotice && (
        <p role="status" className="mx-4 mb-1 flex items-center justify-between gap-2 rounded-well bg-goldsoft px-3 py-2 text-[12.5px] text-goldink">
          {voiceNotice}
          <button onClick={clearNotice} aria-label="Đóng thông báo" className="grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-white/60">
            <Icon name="x" size={14} duo={false} />
          </button>
        </p>
      )}

      {avatar ? (
        <>
          <ViAvatar
            mood={mood}
            state={voiceState}
            caption={lastBot?.text || (lastBot?.live ? '' : GREETING)}
            heard={heard}
            canListen={listen.supported && !full}
            status={msgs.at(-1)?.live ? (msgs.at(-1)?.steps?.at(-1) ?? null) : null}
            onMic={() => {
              setHeard('');
              listen.start();
            }}
            onStop={() => {
              listen.stop();
              cancel();
            }}
          />
          {lastBot?.cards && (
            <div className="px-3 pb-2">
              <RecCarousel cards={lastBot.cards} />
            </div>
          )}
          {/* Thẻ đề xuất đang chờ (có thể không phải tin cuối: đã bấm Xác nhận thì có thêm câu báo). */}
          {(() => {
            const m = [...msgs].reverse().find((x) => x.proposal);
            return m && (isOpen(m) || m === lastBot) ? <div className="flex justify-center px-3 pb-2">{proposalCard(m)}</div> : null;
          })()}
          {(() => {
            const m = [...msgs].reverse().find((x) => x.tx);
            return m && (isTxOpen(m) || m === lastBot) ? <div className="flex justify-center px-3 pb-2">{txCard(m)}</div> : null;
          })()}
          {(() => {
            const m = [...msgs].reverse().find((x) => x.memo);
            return m && (isMemoOpen(m) || m === lastBot) ? <div className="flex justify-center px-3 pb-2">{memoCard(m)}</div> : null;
          })()}
          {lastBot?.challenge && <div className="flex justify-center px-3 pb-2">{challengeCard(lastBot)}</div>}
          {lastBot?.split && <div className="flex justify-center px-3 pb-2">{splitCard(lastBot)}</div>}
          {lastBot?.installment && <div className="flex justify-center px-3 pb-2">{installmentCard(lastBot)}</div>}
          {lastBot?.bank?.length ? <div className="flex justify-center px-3 pb-2">{bankCards(lastBot)}</div> : null}
          {(listen.error || (!canSpeakVi && listen.supported)) && (
            <p role="status" className="mx-4 mb-3 rounded-well bg-well px-3 py-2 text-center text-[12.5px] text-body">
              {listen.error ?? 'Máy này chưa có giọng đọc tiếng Việt, Ví sẽ trả lời bằng chữ.'}
            </p>
          )}
        </>
      ) : (
      <>
      <main ref={mainRef} className="flex-1 space-y-3 overflow-y-auto px-3 py-4" aria-live="polite">
        {msgs.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex items-end gap-1.5'}>
            {m.role === 'bot' && <Vi mood={mood} size={28} labelled={false} className="mb-0.5" />}
            <div className={m.role === 'bot' ? 'min-w-0 flex-1' : 'contents'}>
            {m.role === 'bot' && (m.live || (m.steps && m.steps.length > 0)) && (
              <Steps steps={m.steps ?? []} live={!!m.live && !m.text} startedAt={m.startedAt} elapsedMs={m.elapsedMs} />
            )}
            {(m.role === 'user' || m.text || !m.live) && (
            <div
              className={
                m.role === 'user'
                  ? 'max-w-[80%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-[15px] text-white'
                  : 'max-w-[86%] rounded-2xl rounded-bl-md border border-line bg-white px-3.5 py-2 text-[15px] leading-snug text-heading'
              }
            >
              {m.role === 'bot' && m.typed ? <Typed text={m.text} live={!!m.live} /> : m.text}
            </div>
            )}
            {m.role === 'bot' && !m.live && m.text && canSpeakVi && (
              <button
                onClick={() => (speakingId === String(i) ? cancel() : speak(m.text, undefined, String(i)))}
                aria-label={speakingId === String(i) ? 'Dừng đọc' : 'Nghe câu trả lời này'}
                className={`mt-1 inline-flex min-h-[32px] items-center gap-1 rounded-full px-2 text-[12.5px] font-semibold transition-colors ${
                  speakingId === String(i) ? 'bg-blush text-primary' : 'text-body hover:bg-well hover:text-primary'
                }`}
              >
                <Icon name={speakingId === String(i) ? 'volume-off' : 'volume'} size={14} duo={false} />
                {speakingId === String(i) ? 'Dừng' : 'Nghe'}
              </button>
            )}
            {m.failed && (
              <button
                onClick={() => submit(m.failed!, true)}
                disabled={busy}
                className="mt-1.5 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[13px] font-semibold text-primary hover:bg-blush disabled:opacity-40"
              >
                <Icon name="refresh" size={14} /> Thử lại
              </button>
            )}
            {m.cards && <RecCarousel cards={m.cards} />}
            {proposalCard(m)}
            {txCard(m)}
            {memoCard(m)}
            {challengeCard(m)}
            {splitCard(m)}
            {installmentCard(m)}
            {bankCards(m)}
            {/* Câu hỏi tiếp theo thành nút (Linh 02/12): chỉ dưới tin trả lời mới nhất, bấm là gửi */}
            {m.role === 'bot' && !m.live && i === msgs.length - 1 && m.suggestions && m.suggestions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Hỏi tiếp">
                {m.suggestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => submit(q)}
                    disabled={busy || full}
                    className="press inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-primary/30 bg-white px-3 text-left text-[13.5px] font-semibold text-primary hover:bg-blush disabled:opacity-40"
                  >
                    <Icon name="chat" size={14} duo={false} />
                    {q}
                  </button>
                ))}
              </div>
            )}
            </div>
          </div>
        ))}
        {busy && !msgs.at(-1)?.live && (
          <div className="flex w-14 justify-center gap-1 rounded-2xl rounded-bl-md border border-line bg-white px-3 py-3" aria-label="Trợ lý đang trả lời">
            {[0, 1, 2].map((d) => (
              <span key={d} className="h-1.5 w-1.5 animate-pulse rounded-full bg-body" style={{ animationDelay: `${d * 120}ms` }} />
            ))}
          </div>
        )}
        {full && !busy && (
          <div className="mx-auto max-w-[300px] rounded-well bg-well p-3 text-center">
            <p className="text-[14px] font-semibold text-heading">Phiên chat đã đạt giới hạn {CHAT_MAX_TURNS} tin nhắn.</p>
            <button
              onClick={restart}
              className="press mt-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-well bg-primary px-4 text-[15px] font-bold text-white hover:bg-accent"
            >
              <Icon name="refresh" size={16} /> Bắt đầu phiên mới
            </button>
          </div>
        )}
        <div ref={endRef} />
      </main>

      <div className="scroll-fade-x no-scrollbar flex gap-2 overflow-x-auto px-3 pb-2">
        {QUICK_REPLIES.map((q) => (
          <button
            key={q}
            onClick={() => submit(q)}
            disabled={busy || full}
            className="shrink-0 rounded-full border border-primary/30 bg-white px-3 py-1.5 text-[13px] font-semibold text-primary hover:bg-blush disabled:opacity-40"
          >
            {q}
          </button>
        ))}
      </div>
      {voiceDraft && (
        <div role="status" className="mx-3 mb-2 flex items-center gap-2 rounded-well bg-blush/60 px-3 py-2 text-[13px] text-heading">
          <span className="min-w-0 flex-1">
            Gửi sau <span className="num font-bold">{voiceDraft.left}</span> giây. Nghe sai thì chạm vào ô để sửa.
          </span>
          <button type="button" onClick={() => setVoiceDraft(null)} className="min-h-[36px] rounded-full px-3 font-semibold text-body hover:bg-white">
            Sửa
          </button>
          <button
            type="button"
            onClick={() => {
              const t = voiceDraft.text;
              setVoiceDraft(null);
              void submit(t, false, true);
            }}
            className="min-h-[36px] rounded-full bg-primary px-3 font-bold text-white hover:bg-accent"
          >
            Gửi ngay
          </button>
        </div>
      )}
      {micHelp && !listen.supported && <MicHelp onClose={() => setMicHelp(false)} />}
      <form
        className="mx-3 mb-2 flex items-center gap-1.5 rounded-full bg-white p-1.5 shadow-panel"
        onSubmit={(e) => {
          e.preventDefault();
          const d = voiceDraft;
          setVoiceDraft(null);
          void submit(input, false, d !== null && d.text === input);
        }}
      >
        {!listen.supported && (
          <button
            type="button"
            onClick={() => setMicHelp((v) => !v)}
            aria-label="Vì sao chưa nói được"
            aria-expanded={micHelp}
            className="press grid h-11 w-11 shrink-0 place-items-center rounded-full bg-well text-body hover:bg-blush hover:text-primary"
          >
            <Icon name="mic-off" size={20} duo={false} />
          </button>
        )}
        {listen.supported && (
          <span className="relative grid shrink-0 place-items-center">
          {(listen.listening || speaking) && <VoiceOrb state={listen.listening ? 'listening' : 'speaking'} size={76} />}
          <button
            type="button"
            onClick={() => (listen.listening ? listen.stop() : listen.start())}
            disabled={busy || full}
            aria-label={listen.listening ? 'Dừng nghe' : 'Nói câu hỏi'}
            aria-pressed={listen.listening}
            className={`press relative grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-40 ${
              listen.listening ? 'bg-danger text-white' : 'bg-blush text-primary hover:bg-primary hover:text-white'
            }`}
          >
            <Icon name="mic" size={20} duo={false} />
          </button>
          </span>
        )}
        <input
          value={input}
          onFocus={() => setVoiceDraft(null)} // chạm vào ô để sửa chữ nghe sai: dừng đếm, người dùng tự bấm Gửi
          onChange={(e) => {
            setVoiceDraft(null);
            setInput(e.target.value);
          }}
          disabled={full}
          aria-label="Câu hỏi cho trợ lý"
          // Bàn phím điện thoại hiện phím "Gửi", không gợi ý mật khẩu/địa chỉ (QC bắt bẻ 01/12, NT-021)
          enterKeyHint="send"
          autoComplete="off"
          autoCapitalize="sentences"
          placeholder={full ? 'Đã hết lượt, bấm “Bắt đầu phiên mới”' : 'Hỏi Ví, hoặc nhắn "cà phê 45k"...'}
          className="min-w-0 flex-1 rounded-full bg-transparent px-3 py-2 text-base text-heading outline-none placeholder:text-body focus-visible:bg-well/60"
        />
        <button
          disabled={busy || full || !input.trim()}
          aria-label="Gửi"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary text-white transition-colors hover:bg-accent disabled:opacity-40"
        >
          <Icon name="send" size={18} />
        </button>
      </form>
      {listen.error && (
        <p role="status" className="bg-white px-4 pb-2 text-[12.5px] text-dangerink">
          {listen.error}
        </p>
      )}
      </>
      )}
    </div>
  );
}

/**
 * Caption tiến trình khi trợ lý tra số liệu (như phiên chat có tool): bước đang chạy có chấm nhấp nháy, bước xong có dấu
 * tick. Trả lời xong thì thu gọn thành một dòng.
 */
/**
 * Các bước Ví đang làm, như phiên chat có công cụ: bước hiện tại chạy chữ ánh sáng và đếm giây, bước xong có dấu tích.
 * Chưa có bước nào thì hiện "Ví đang suy nghĩ…". Xong thì thu gọn thành "Đã tra N bước · X giây", bấm để xem lại.
 */
function Steps({ steps, live, startedAt, elapsedMs }: { steps: string[]; live: boolean; startedAt?: number; elapsedMs?: number }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [live]);
  const secs = (ms: number) => `${(Math.round(ms / 100) / 10).toString().replace('.', ',')} giây`;
  if (!live) {
    if (steps.length === 0) return null;
    return (
      <div className="mb-1">
        <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex items-center gap-1 rounded-full px-1 text-[12px] font-semibold text-body hover:text-heading">
          <Icon name="check" size={13} duo={false} className="text-success" /> Đã tra {steps.length} bước
          {elapsedMs ? ` · ${secs(elapsedMs)}` : ''}
          <Icon name="chevron-down" size={13} duo={false} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && (
          <ol className="mt-1 space-y-0.5 border-l-2 border-line pl-2.5">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-1.5 text-[12.5px] text-body">
                <Icon name="check" size={13} duo={false} className="text-success" /> {s}
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }
  const waited = startedAt ? now - startedAt : 0;
  const current = steps.at(-1) ?? 'Ví đang suy nghĩ…';
  return (
    <ol className="mb-1.5 space-y-0.5" aria-label="Các bước trợ lý đang làm">
      {steps.slice(0, -1).map((s, i) => (
        <li key={i} className="step-in flex items-center gap-1.5 text-[12.5px] text-body">
          <Icon name="check" size={14} duo={false} className="text-success" />
          {s}
        </li>
      ))}
      <li className="step-in flex items-center gap-1.5 text-[12.5px] font-semibold" aria-live="polite">
        <span className="grid h-3.5 w-3.5 place-items-center" aria-hidden>
          <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
        </span>
        <span className="shimmer-text">{current}</span>
        {waited >= 1500 && <span className="num font-normal text-body">· {Math.floor(waited / 1000)} giây</span>}
      </li>
    </ol>
  );
}

/**
 * Chữ hiện dần như đang gõ, bám theo chữ máy chủ gửi về: phần chưa hiện càng nhiều thì hiện càng nhanh, tối thiểu ~30
 * ký tự/giây. Câu bị rút lại (chữ ngắn đi) thì gõ lại từ đầu. Giảm chuyển động thì hiện ngay.
 */
function Typed({ text, live }: { text: string; live: boolean }) {
  const [n, setN] = useState(0);
  const shown = useRef(0);
  useEffect(() => {
    if (shown.current > text.length) {
      shown.current = 0;
      setN(0);
    }
    if (shown.current >= text.length) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      shown.current = text.length;
      setN(text.length);
      return;
    }
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const step = (now: number) => {
      const backlog = text.length - shown.current;
      if (backlog <= 0) return;
      // Bám đuổi êm: luôn hiện thêm một phần của phần còn lại (hằng số thời gian ~0,3 giây), tối thiểu ~30 ký tự/giây,
      // nên chữ về theo cụm vẫn chảy đều chứ không giật.
      const dt = Math.min(0.1, (now - last) / 1000);
      acc += Math.max(30 * dt, backlog * (1 - Math.exp(-dt / 0.3)));
      last = now;
      const k = Math.floor(acc);
      if (k > 0) {
        acc -= k;
        shown.current = Math.min(text.length, shown.current + k);
        setN(shown.current);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [text]);
  const typing = live || n < text.length;
  return (
    <>
      {/* Đang gõ thì ẩn với trình đọc màn hình để nó đọc cả câu một lần khi xong, không đọc từng mẩu. */}
      <span aria-hidden={typing || undefined}>{text.slice(0, n)}</span>
      {typing && text && <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-primary/60" aria-hidden />}
    </>
  );
}

/** Giây chờ trước khi gửi câu vừa nói ở chế độ chat. */
const VOICE_SEND_DELAY = 3;

/** Trình duyệt trong ứng dụng (Zalo, Messenger, Facebook, Instagram, TikTok, Line) thường chặn micro. */
const inAppBrowser = () => /zalo|fban|fbav|messenger|instagram|line\/|tiktok|musical_ly/i.test(navigator.userAgent);
const isFirefox = () => /firefox|fxios/i.test(navigator.userAgent);

/** Giải thích khi trình duyệt không nhận giọng nói, kèm cách mở bằng trình duyệt khác (QC trợ lý 02/12: micro bị ẩn). */
function MicHelp({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const why = inAppBrowser()
    ? 'Trình duyệt trong Zalo, Messenger hay Facebook chưa cho dùng micro. Bấm nút ⋯ ở góc màn hình rồi chọn "Mở bằng trình duyệt" (Chrome hoặc Safari).'
    : isFirefox()
      ? 'Firefox chưa nhận giọng nói tiếng Việt. Mở trang này bằng Chrome, Edge hoặc Safari để nói với Ví.'
      : 'Trình duyệt này chưa nhận giọng nói. Mở trang này bằng Chrome, Edge hoặc Safari để nói với Ví.';
  return (
    <div role="status" className="mx-3 mb-2 rounded-well bg-well px-3 py-2.5 text-[13px] leading-snug text-heading">
      <p>{why}</p>
      <p className="mt-1 text-body">Bạn vẫn gõ được như khi nói, ví dụ "cà phê 45k".</p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(location.href).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
          className="min-h-[36px] rounded-full bg-white px-3 font-semibold text-primary hover:bg-blush"
        >
          {copied ? 'Đã chép đường dẫn' : 'Chép đường dẫn'}
        </button>
        <button type="button" onClick={onClose} className="min-h-[36px] rounded-full px-3 font-semibold text-body hover:bg-white">
          Đóng
        </button>
      </div>
    </div>
  );
}
