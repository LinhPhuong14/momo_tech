import { useEffect, useRef, useState } from 'react';
import { CHAT_MAX_TURNS, QUICK_REPLIES, type ChatResponse, type Mood, type RecommendationCard } from '@app/shared';
import { api } from '../api';
import { RecCarousel } from '../components/RecCards';
import { Vi } from '../components/Vi';
import { Icon } from '../components/Icon';

interface Msg {
  role: 'user' | 'bot';
  text: string;
  cards?: RecommendationCard[] | null;
  failed?: string; // tin user gửi lỗi → nút thử lại
}

const GREETING = 'Xin chào! Tôi có thể tra cứu ngân sách và gợi ý chỗ chi tiêu phù hợp. Hỏi tôi nhé!';

interface Props {
  /** Mặc định gọi API thật; demo truyền client có dự phòng. */
  send?: (message: string, sessionId: string) => Promise<ChatResponse>;
  /** Nét mặt của Ví ở đầu khung chat (theo ngân sách hiện tại). */
  mood?: Mood;
  /** true: lấp đầy khung cha (demo); false: chiếm cả màn hình (route /chat). */
  embedded?: boolean;
}

/** T34 — màn chat (US-06). */
export function ChatPage({ send = api.chat, mood = 'calm', embedded = false }: Props) {
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const [msgs, setMsgs] = useState<Msg[]>([{ role: 'bot', text: GREETING }]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);
  const full = turns >= CHAT_MAX_TURNS;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, busy]);

  /** FLOW 5.8: phiên mới = session_id mới, xoá hội thoại (giữ lời chào), đếm lại từ 0. */
  function restart() {
    setSessionId(crypto.randomUUID());
    setMsgs([{ role: 'bot', text: GREETING }]);
    setTurns(0);
    setInput('');
  }

  async function submit(text: string, retry = false) {
    const t = text.trim();
    if (!t || busy || full) return;
    setInput('');
    setMsgs((m) => (retry ? m.filter((x) => x.failed !== t) : m).concat({ role: 'user', text: t }));
    setBusy(true);
    try {
      const r = await send(t, sessionId);
      setTurns(r.intent === 'limit_reached' ? CHAT_MAX_TURNS : r.turn_count);
      setMsgs((m) => [...m, { role: 'bot', text: r.reply, cards: r.recommendation_cards }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'bot', text: `Chưa gửi được: ${(e as Error).message}.`, failed: t }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`${embedded ? 'h-full' : 'h-screen-safe mx-auto max-w-md'} flex flex-col bg-canvas`}>
      <header className="flex items-center gap-3 border-b border-line bg-white px-4 py-2.5">
        <Vi mood={mood} size={40} labelled={false} />
        <div className="min-w-0 flex-1">
          <h1 className="text-[16px] font-bold text-heading">Trợ lý Ví</h1>
          <p className="text-[12px] text-body">Trả lời theo số liệu tháng này</p>
        </div>
        <span className="num rounded-full bg-well px-2.5 py-1 text-[12px] font-semibold text-body">
          {turns}/{CHAT_MAX_TURNS} tin nhắn
        </span>
      </header>

      <main className="flex-1 space-y-3 overflow-y-auto px-3 py-4" aria-live="polite">
        {msgs.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex items-end gap-1.5'}>
            {m.role === 'bot' && <Vi mood={mood} size={28} labelled={false} className="mb-0.5" />}
            <div className={m.role === 'bot' ? 'min-w-0 flex-1' : 'contents'}>
            <div
              className={
                m.role === 'user'
                  ? 'max-w-[80%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-[15px] text-white'
                  : 'max-w-[86%] rounded-2xl rounded-bl-md border border-line bg-white px-3.5 py-2 text-[15px] leading-snug text-heading'
              }
            >
              {m.text}
            </div>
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
            </div>
          </div>
        ))}
        {busy && (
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

      <div className="no-scrollbar flex gap-2 overflow-x-auto px-3 pb-2">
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
      <form
        className="flex gap-2 border-t border-line bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={full}
          aria-label="Câu hỏi cho trợ lý"
          placeholder={full ? 'Đã hết lượt, bấm “Bắt đầu phiên mới”' : 'Hỏi về ngân sách của bạn...'}
          className="min-w-0 flex-1 rounded-full border border-line bg-canvas px-4 py-2 text-base text-heading outline-none placeholder:text-body focus:border-primary"
        />
        <button
          disabled={busy || full || !input.trim()}
          aria-label="Gửi"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary text-white transition-colors hover:bg-accent disabled:opacity-40"
        >
          <Icon name="send" size={18} />
        </button>
      </form>
    </div>
  );
}
