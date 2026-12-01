import { useCallback, useEffect, useRef, useState } from 'react';
import { speakableVI, takeSentences } from '@app/shared';
import { api, ttsKnownDisabled } from '../api';

/**
 * Giọng nói cho trợ lý Ví, dùng Web Speech API của trình duyệt (không qua server của app, không tốn tiền):
 * - nghe: SpeechRecognition tiếng Việt (Chrome, Edge, Safari; Firefox không có → ẩn nút mic);
 * - đọc: giọng tiếng Việt của máy chủ (POST /api/tts) nếu bật, không thì speechSynthesis với giọng vi-VN của máy.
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

/**
 * Phát âm thanh giọng đọc của máy chủ qua một thẻ <audio> dùng chung, nối vào AnalyserNode để vòng sáng nhún theo
 * âm lượng thật khi Ví nói (giọng của trình duyệt thì không đọc được âm lượng, vòng sáng dùng nhịp giả lập).
 */
let audioEl: HTMLAudioElement | null = null;
let audioCtx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let playingServer = false;

function audioOut(): HTMLAudioElement {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.preload = 'auto';
    try {
      audioCtx = new AudioContext();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      audioCtx.createMediaElementSource(audioEl).connect(analyser);
      analyser.connect(audioCtx.destination);
    } catch {
      audioCtx = null;
      analyser = null; // không có Web Audio: vẫn phát bình thường
    }
  }
  return audioEl;
}

/** AnalyserNode của giọng máy chủ khi đang phát; null nếu đang dùng giọng trình duyệt hoặc im lặng. */
export function speechAnalyser(): AnalyserNode | null {
  return playingServer ? analyser : null;
}

function stopAll() {
  if (audioEl) {
    audioEl.pause();
    audioEl.removeAttribute('src');
  }
  playingServer = false;
  if (canSpeak()) window.speechSynthesis.cancel();
}

/** Bộ đọc theo luồng: nhận chữ dần (push), đọc từng câu ngay khi đủ câu; `end` báo hết chữ. */
export interface SpeechStream {
  push(text: string): void;
  end(onDone?: () => void): void;
}

interface Item {
  text: string;
  audio: Promise<Blob | null>;
}

/**
 * Đọc câu trả lời bằng giọng tiếng Việt, từng câu một: câu nào xong chữ là gửi lấy âm thanh ngay (POST /api/tts), câu
 * sau được lấy trong lúc câu trước đang phát nên giữa các câu gần như không có khoảng lặng. Máy chủ chưa bật hoặc lỗi
 * thì câu đó dùng giọng vi-VN của trình duyệt; không có cả hai thì bỏ qua. `speakingId` cho biết tin nào đang được đọc.
 */
export function useSpeak() {
  const [speaking, setSpeaking] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [hasVoice, setHasVoice] = useState(() => canSpeak() && viVoice() !== null);
  const [serverVoice, setServerVoice] = useState(() => !ttsKnownDisabled());
  /** Không đọc được câu nào (giọng máy chủ lỗi, máy không có giọng vi-VN): báo ngắn thay vì im lặng (QC 30/11). */
  const [notice, setNotice] = useState<string | null>(null);
  const token = useRef(0);

  useEffect(() => {
    if (!canSpeak()) return;
    const update = () => setHasVoice(viVoice() !== null);
    update();
    window.speechSynthesis.addEventListener?.('voiceschanged', update);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', update);
  }, []);
  useEffect(() => () => stopAll(), []);

  /** Phát một câu; resolve khi đọc xong hoặc bị huỷ. */
  const playOne = useCallback(async (item: Item, t: number): Promise<void> => {
    const blob = await item.audio;
    if (t !== token.current) return;
    if (blob) {
      const el = audioOut();
      const url = URL.createObjectURL(blob);
      try {
        await new Promise<void>((resolve) => {
          el.onended = el.onerror = el.onpause = () => resolve();
          el.src = url;
          void audioCtx?.resume();
          playingServer = true;
          el.play().catch(() => {
            playingServer = false;
            resolve();
          });
        });
      } finally {
        URL.revokeObjectURL(url);
        playingServer = false;
      }
      return;
    }
    setServerVoice(!ttsKnownDisabled());
    const voice = canSpeak() ? viVoice() : null;
    if (!voice) {
      setNotice('Giọng đọc đang tạm lỗi, Ví chỉ hiện chữ lúc này.');
      return;
    }
    if (!ttsKnownDisabled()) setNotice(null);
    await new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance(speakableVI(item.text));
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 1.05;
      u.onend = u.onerror = () => resolve();
      window.speechSynthesis.speak(u);
    });
  }, []);

  /** Bắt đầu một lượt đọc mới (huỷ lượt cũ). */
  const stream = useCallback(
    (id: string | null = null): SpeechStream => {
      const t = ++token.current;
      stopAll();
      setSpeakingId(id);
      const queue: Item[] = [];
      let buf = '';
      let ended = false;
      let running = false;
      let onDone: (() => void) | undefined;
      const finish = () => {
        if (t !== token.current) return;
        setSpeaking(false);
        setSpeakingId(null);
        onDone?.();
      };
      const pump = async () => {
        if (running) return;
        running = true;
        while (t === token.current && queue.length > 0) await playOne(queue.shift()!, t);
        running = false;
        if (t === token.current && ended && queue.length === 0) finish();
      };
      const enqueue = (sentences: string[]) => {
        for (const text of sentences) queue.push({ text, audio: api.tts(text) });
        if (sentences.length > 0) {
          setSpeaking(true);
          void pump();
        }
      };
      return {
        push(text) {
          if (t !== token.current || ended) return;
          buf += text;
          const r = takeSentences(buf, false);
          buf = r.rest;
          enqueue(r.out);
        },
        end(cb) {
          if (t !== token.current || ended) return;
          onDone = cb;
          const r = takeSentences(buf, true);
          buf = '';
          enqueue(r.out);
          ended = true;
          if (!running && queue.length === 0) finish();
        },
      };
    },
    [playOne],
  );

  /** Đọc trọn một đoạn chữ (vẫn tách câu để câu đầu phát sớm). */
  const speak = useCallback(
    (text: string, onDone?: () => void, id: string | null = null) => {
      const s = stream(id);
      s.push(text);
      s.end(onDone);
    },
    [stream],
  );

  const cancel = useCallback(() => {
    token.current++;
    stopAll();
    setSpeaking(false);
    setSpeakingId(null);
  }, []);

  return { speak, stream, cancel, speaking, speakingId, supported: hasVoice || serverVoice, notice, clearNotice: () => setNotice(null) };
}
