import { useEffect, useRef } from 'react';
import { speechAnalyser } from './useSpeech';

/**
 * Mức "năng lượng" 0..1 cho vòng sáng của voice agent, ghi thẳng vào CSS variable `--lvl` của phần tử (không re-render):
 * - listening: âm lượng micro thật (Web Audio AnalyserNode, RMS), đi kèm SpeechRecognition;
 * - speaking: giọng máy chủ thì đọc âm lượng thật của thẻ audio; giọng trình duyệt (speechSynthesis) không đọc được
 *   âm thanh nên tạo nhịp giả lập từ các dao động chồng nhau;
 * - còn lại: thở chậm.
 * Giảm chuyển động thì giữ mức cố định.
 */
/** `mode = null`: tắt (phần tử cha đã đo, phần tử này chỉ thừa hưởng biến CSS). */
export function useVoiceLevel<T extends HTMLElement>(mode: 'idle' | 'listening' | 'thinking' | 'speaking' | null) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || mode === null) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      el.style.setProperty('--lvl', mode === 'idle' ? '0.1' : '0.4');
      return;
    }
    let raf = 0;
    let level = 0;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let buf: Uint8Array<ArrayBuffer> | null = null;
    let speakBuf: Uint8Array<ArrayBuffer> | null = null;
    let alive = true;

    if (mode === 'listening' && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
        .then((s) => {
          if (!alive) return s.getTracks().forEach((t) => t.stop());
          stream = s;
          ctx = new AudioContext();
          analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          buf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
          ctx.createMediaStreamSource(s).connect(analyser);
        })
        .catch(() => undefined); // không có quyền micro: vẫn chạy nhịp giả lập
    }

    const t0 = performance.now();
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      let target: number;
      if (mode === 'listening' && analyser && buf) {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i]! - 128) / 128;
          sum += v * v;
        }
        target = Math.min(1, Math.sqrt(sum / buf.length) * 5);
      } else if (mode === 'speaking' && speechAnalyser()) {
        // Giọng của máy chủ: đọc âm lượng thật từ thẻ audio.
        const an = speechAnalyser()!;
        if (!speakBuf || speakBuf.length !== an.fftSize) speakBuf = new Uint8Array(new ArrayBuffer(an.fftSize));
        an.getByteTimeDomainData(speakBuf);
        let sum = 0;
        for (let i = 0; i < speakBuf.length; i++) {
          const v = (speakBuf[i]! - 128) / 128;
          sum += v * v;
        }
        target = Math.min(1, Math.sqrt(sum / speakBuf.length) * 4);
      } else if (mode === 'speaking') {
        // Nhịp nói: âm tiết ~4-6 Hz, cụm câu ~0,7 Hz.
        target = 0.35 + 0.3 * Math.abs(Math.sin(t * 5.3)) * (0.6 + 0.4 * Math.sin(t * 0.7 * Math.PI * 2)) + 0.12 * Math.sin(t * 11);
      } else if (mode === 'listening') {
        target = 0.25 + 0.1 * Math.sin(t * 3);
      } else if (mode === 'thinking') {
        target = 0.2 + 0.08 * Math.sin(t * 2.2);
      } else {
        target = 0.08 + 0.05 * Math.sin(t * 1.1);
      }
      level += (Math.max(0, Math.min(1, target)) - level) * 0.18;
      el.style.setProperty('--lvl', level.toFixed(3));
      el.style.setProperty('--spin', `${(t * (mode === 'speaking' ? 60 : mode === 'listening' ? 40 : 14)) % 360}deg`);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((tr) => tr.stop());
      void ctx?.close();
    };
  }, [mode]);

  return ref;
}
