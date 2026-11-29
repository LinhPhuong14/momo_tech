import { useEffect, useRef, useState } from 'react';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

/**
 * Số chạy từ giá trị cũ tới giá trị mới (lần đầu chạy từ 0): sau khi thêm khoản chi, "Còn chi được" trôi xuống đúng
 * bằng khoản vừa trừ, nên người dùng thấy được nguyên nhân và kết quả. Giảm chuyển động → nhảy thẳng tới số cuối.
 * Luôn trả số nguyên (VND), số cuối luôn đúng bằng `value`.
 * `memo`: nhớ số đã hiện qua các lần mở lại màn trong phiên, để quay lại Tổng quan không đếm lại từ 0 mỗi lần.
 */
const last = new Map<string, number>();

export function useCountUp(value: number, memo?: string, ms = 700): number {
  const [shown, setShown] = useState<number>(() => (reduced() ? value : ((memo ? last.get(memo) : undefined) ?? 0)));
  const from = useRef(shown);
  useEffect(() => {
    if (reduced()) {
      from.current = value;
      if (memo) last.set(memo, value);
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const v = Math.round(a + (value - a) * easeOutExpo(t));
      from.current = v;
      if (memo) last.set(memo, v);
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, memo, ms]);
  return shown;
}
