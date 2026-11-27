import { useEffect, useRef, useState } from 'react';
import { CHAT_MAX_TURNS, QUICK_REPLIES, type RecommendationCard } from '@app/shared';
import { api } from '../api';
import { RecCarousel } from '../components/RecCards';

interface Msg {
  role: 'user' | 'bot';
  text: string;
  cards?: RecommendationCard[] | null;
}

const GREETING = 'Xin chào! Tôi có thể tra cứu ngân sách và gợi ý chỗ chi tiêu phù hợp. Hỏi tôi nhé!';

/** T34 — bản khởi đầu của màn chat (US-06). Linh hoàn thiện; Thắng gắn vào router/bottom nav. */
export function ChatPage() {
  const [sessionId] = useState(() => crypto.randomUUID());
  const [msgs, setMsgs] = useState<Msg[]>([{ role: 'bot', text: GREETING }]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);
  const full = turns >= CHAT_MAX_TURNS;

  useEffect(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), [msgs, busy]);

  async function send(text: string) {
    const t = text.trim();
    if (!t || busy || full) return;
    setInput('');
    setMsgs((m) => [...m, { role: 'user', text: t }]);
    setBusy(true);
    try {
      const r = await api.chat(t, sessionId);
      setTurns(r.intent === 'limit_reached' ? CHAT_MAX_TURNS : r.turn_count);
      setMsgs((m) => [...m, { role: 'bot', text: r.reply, cards: r.recommendation_cards }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'bot', text: (e as Error).message }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-screen-safe mx-auto flex max-w-md flex-col bg-page">
      <header className="flex items-center justify-between bg-primary px-4 py-3 text-white">
        <h1 className="font-semibold">[AppName] Assistant</h1>
        <span className="text-xs opacity-80">
          {turns}/{CHAT_MAX_TURNS} tin nhắn
        </span>
      </header>

      <main className="flex-1 space-y-3 overflow-y-auto px-3 py-4">
        {msgs.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'flex justify-end' : ''}>
            <div
              className={
                m.role === 'user'
                  ? 'max-w-[80%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-white'
                  : 'max-w-[85%] rounded-2xl rounded-bl-sm bg-white px-3 py-2 text-sm'
              }
            >
              {m.text}
            </div>
            {m.cards && <RecCarousel cards={m.cards} />}
          </div>
        ))}
        {busy && <div className="w-12 rounded-2xl bg-white px-3 py-2 text-center text-sm tracking-widest text-muted">•••</div>}
        <div ref={endRef} />
      </main>

      <div className="flex gap-2 overflow-x-auto px-3 pb-2">
        {QUICK_REPLIES.map((q) => (
          <button
            key={q}
            onClick={() => send(q)}
            disabled={busy || full}
            className="shrink-0 rounded-full border border-primary px-3 py-1 text-xs text-primary disabled:opacity-40"
          >
            {q}
          </button>
        ))}
      </div>
      <form
        className="flex gap-2 border-t bg-white p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={full}
          placeholder={full ? 'Đã hết lượt, tải lại trang để tiếp tục' : 'Hỏi về ngân sách của bạn...'}
          className="flex-1 rounded-full border px-4 py-2 text-base outline-none focus:border-primary"
        />
        <button disabled={busy || full || !input.trim()} className="rounded-full bg-primary px-4 text-sm text-white disabled:opacity-40">
          Gửi
        </button>
      </form>
    </div>
  );
}
