import { useCallback, useEffect, useRef, useState } from 'react';
import { speakableVI } from '@app/shared';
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

/**
 * Đọc câu trả lời bằng giọng tiếng Việt: ưu tiên giọng tự nhiên của máy chủ (POST /api/tts), máy chủ chưa bật hoặc lỗi
 * thì dùng giọng vi-VN có sẵn của trình duyệt; không có cả hai thì bỏ qua. `speakingId` cho biết câu nào đang được đọc.
 */
export function useSpeak() {
  const [speaking, setSpeaking] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [hasVoice, setHasVoice] = useState(() => canSpeak() && viVoice() !== null);
  const [serverVoice, setServerVoice] = useState(() => !ttsKnownDisabled());
  const token = useRef(0);

  useEffect(() => {
    if (!canSpeak()) return;
    const update = () => setHasVoice(viVoice() !== null);
    update();
    window.speechSynthesis.addEventListener?.('voiceschanged', update);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', update);
  }, []);
  useEffect(() => () => stopAll(), []);

  const done = useCallback((t: number, onDone?: () => void) => {
    if (t !== token.current) return;
    playingServer = false;
    setSpeaking(false);
    setSpeakingId(null);
    onDone?.();
  }, []);

  const speakBrowser = useCallback(
    (text: string, t: number, onDone?: () => void) => {
      const voice = canSpeak() ? viVoice() : null;
      if (!voice) return done(t, onDone);
      const u = new SpeechSynthesisUtterance(speakableVI(text));
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 1.05;
      u.onstart = () => t === token.current && setSpeaking(true);
      u.onend = u.onerror = () => done(t, onDone);
      window.speechSynthesis.speak(u);
    },
    [done],
  );

  const speak = useCallback(
    (text: string, onDone?: () => void, id: string | null = null) => {
      const t = ++token.current;
      stopAll();
      setSpeakingId(id);
      setSpeaking(true); // hiện trạng thái ngay trong lúc chờ âm thanh
      void (async () => {
        const blob = await api.tts(text);
        if (t !== token.current) return;
        if (!blob) {
          setServerVoice(!ttsKnownDisabled());
          return speakBrowser(text, t, onDone);
        }
        const el = audioOut();
        const url = URL.createObjectURL(blob);
        el.src = url;
        el.onended = el.onerror = () => {
          URL.revokeObjectURL(url);
          done(t, onDone);
        };
        try {
          await audioCtx?.resume();
          playingServer = true;
          await el.play();
        } catch {
          playingServer = false;
          URL.revokeObjectURL(url);
          speakBrowser(text, t, onDone); // trình duyệt chặn tự phát: thử giọng trình duyệt
        }
      })();
    },
    [done, speakBrowser],
  );

  const cancel = useCallback(() => {
    token.current++;
    stopAll();
    setSpeaking(false);
    setSpeakingId(null);
  }, []);

  return { speak, cancel, speaking, speakingId, supported: hasVoice || serverVoice };
}
