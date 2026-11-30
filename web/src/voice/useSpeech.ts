import { useCallback, useEffect, useRef, useState } from 'react';
import { speakableVI } from '@app/shared';

/**
 * Giọng nói cho trợ lý Ví, dùng Web Speech API của trình duyệt (không qua server của app, không tốn tiền):
 * - nghe: SpeechRecognition tiếng Việt (Chrome, Edge, Safari; Firefox không có → ẩn nút mic);
 * - đọc: speechSynthesis với giọng vi-VN nếu máy có, không có thì không đọc.
 * Lưu ý quyền riêng tư: Chrome/Edge gửi âm thanh tới máy chủ nhận dạng của trình duyệt; UI phải nói rõ điều này.
 */

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const canListen = () => recognitionCtor() !== null;
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

const ERRORS: Record<string, string> = {
  'not-allowed': 'Chưa được cấp quyền micro. Bật quyền micro cho trang này rồi thử lại.',
  'service-not-allowed': 'Trình duyệt không cho dùng nhận dạng giọng nói.',
  'no-speech': 'Chưa nghe thấy gì, thử nói lại nhé.',
  'audio-capture': 'Không tìm thấy micro.',
  network: 'Mất kết nối tới dịch vụ nhận dạng giọng nói.',
};

/** Nghe một câu: trả chữ tạm thời khi đang nói và câu cuối khi người dùng ngừng nói. */
export function useListen(opts: { onFinal: (text: string) => void; onInterim?: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<RecognitionLike | null>(null);
  const cb = useRef(opts);
  cb.current = opts;

  const stop = useCallback(() => rec.current?.stop(), []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return setError('Trình duyệt này chưa hỗ trợ nhận dạng giọng nói. Dùng Chrome hoặc Edge nhé.');
    rec.current?.abort();
    window.speechSynthesis?.cancel(); // đang đọc thì dừng để không tự nghe chính mình
    const r = new Ctor();
    r.lang = 'vi-VN';
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    let finalText = '';
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      cb.current.onInterim?.((finalText + interim).trim());
    };
    r.onerror = (e) => {
      if (e.error !== 'aborted') setError(ERRORS[e.error] ?? 'Chưa nhận dạng được giọng nói, thử lại nhé.');
    };
    r.onend = () => {
      setListening(false);
      rec.current = null;
      const t = finalText.trim();
      if (t) cb.current.onFinal(t);
    };
    setError(null);
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setError('Chưa bật được micro, thử lại nhé.');
    }
  }, []);

  useEffect(() => () => rec.current?.abort(), []);
  return { listening, error, start, stop, supported: canListen() };
}

function viVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => v.lang?.toLowerCase().startsWith('vi')) ?? null;
}

/** Đọc câu trả lời bằng giọng tiếng Việt; `speaking` để avatar nhép miệng. */
export function useSpeak() {
  const [speaking, setSpeaking] = useState(false);
  const [hasVoice, setHasVoice] = useState(() => canSpeak() && viVoice() !== null);

  useEffect(() => {
    if (!canSpeak()) return;
    const update = () => setHasVoice(viVoice() !== null);
    update();
    window.speechSynthesis.addEventListener?.('voiceschanged', update);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', update);
      window.speechSynthesis.cancel();
    };
  }, []);

  const speak = useCallback((text: string, onDone?: () => void) => {
    if (!canSpeak()) return onDone?.();
    const voice = viVoice();
    if (!voice) return onDone?.();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(speakableVI(text));
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 1.05;
    u.onstart = () => setSpeaking(true);
    u.onend = u.onerror = () => {
      setSpeaking(false);
      onDone?.();
    };
    window.speechSynthesis.speak(u);
  }, []);

  const cancel = useCallback(() => {
    if (canSpeak()) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  return { speak, cancel, speaking, supported: hasVoice };
}
