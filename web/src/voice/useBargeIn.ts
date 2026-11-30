import { useEffect, useRef } from 'react';
import { speechAnalyser } from './useSpeech';

/**
 * Nói chen (barge-in) như giữa người với người: trong lúc Ví đang đọc, micro vẫn mở (có khử tiếng vọng của trình duyệt);
 * người dùng nói đủ lâu thì gọi `onBargeIn` để dừng đọc và chuyển sang nghe.
 *
 * Phát hiện giọng nói bằng năng lượng (RMS) chứ không nhận dạng chữ, để phản ứng trong khoảng 1/4 giây:
 * - đo nền ồn 300 ms đầu rồi lấy ngưỡng = nền × 3, kẹp trong [MIN_RMS, MAX_BASE];
 * - khi giọng máy chủ đang phát (đọc được âm lượng ra loa), nâng ngưỡng theo âm lượng đó để tiếng Ví lọt vào micro
 *   (nếu khử vọng chưa sạch) không tự ngắt chính mình;
 * - phải vượt ngưỡng liên tục HOLD_MS mới tính là người dùng nói (bỏ qua tiếng gõ, tiếng động ngắn).
 * Chỉ mở micro khi đã có quyền micro, để không bật hộp xin quyền giữa lúc Ví đang đọc.
 */
const CALIBRATE_MS = 300;
const HOLD_MS = 260;
const MIN_RMS = 0.035;
const MAX_BASE = 0.09;
// Phần tiếng Ví còn lọt vào micro sau khử vọng thường chỉ khoảng 10–30% biên độ phát ra.
const ECHO_FACTOR = 0.35;

async function micGranted(): Promise<boolean> {
  try {
    const st = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    return st?.state === 'granted';
  } catch {
    return false; // Safari cũ không hỗ trợ query micro: không tự mở
  }
}

function rms(an: AnalyserNode, buf: Uint8Array<ArrayBuffer>): number {
  an.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i]! - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / buf.length);
}

export function useBargeIn(active: boolean, onBargeIn: () => void) {
  const cb = useRef(onBargeIn);
  cb.current = onBargeIn;

  useEffect(() => {
    if (!active || !navigator.mediaDevices?.getUserMedia) return;
    let alive = true;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;

    void (async () => {
      if (!(await micGranted()) || !alive) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch {
        return;
      }
      if (!alive) return stream.getTracks().forEach((t) => t.stop());
      ctx = new AudioContext();
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(new ArrayBuffer(an.fftSize));
      const outBuf = new Uint8Array(new ArrayBuffer(512));
      const t0 = performance.now();
      let floor = 0;
      let n = 0;
      let since: number | null = null;
      const tick = (now: number) => {
        if (!alive) return;
        const level = rms(an, buf);
        if (now - t0 < CALIBRATE_MS) {
          floor += level;
          n++;
        } else {
          // Kẹp trần MAX_BASE: lỡ đo nền đúng lúc người dùng đang nói thì ngưỡng vẫn không cao tới mức không bao giờ ngắt.
          const base = Math.min(MAX_BASE, Math.max(MIN_RMS, (floor / Math.max(1, n)) * 3));
          const out = speechAnalyser();
          const echo = out ? rms(out, outBuf.length === out.fftSize ? outBuf : new Uint8Array(new ArrayBuffer(out.fftSize))) * ECHO_FACTOR : 0;
          if (level > base + echo) {
            since ??= now;
            if (now - since >= HOLD_MS) {
              alive = false;
              cb.current();
              return;
            }
          } else since = null;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    })();

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close();
    };
  }, [active]);
}
