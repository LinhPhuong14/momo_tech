import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Tutorial tooltip cho Tổng quan lần đầu (FLOW 1.4, spec 3.1 "Xem dashboard lần đầu → Tutorial tooltip ngắn").
 * Onboarding xong thì `queueTour()`; Tổng quan hiện tour một lần rồi xoá cờ. Không thư viện (Change Boundaries #10).
 * Mỗi bước trỏ vào phần tử có `data-tour="<target>"`; phần tử không có trên màn thì bỏ qua bước đó.
 */

const KEY = 'vi_tour_pending';

export function queueTour() {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // chế độ riêng tư chặn localStorage: bỏ tour, không chặn onboarding
  }
}

export function tourPending(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

function clearTour() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* như trên */
  }
}

export interface TourStep {
  target: string;
  title: string;
  text: string;
}

const PAD = 6;
const GAP = 14;
const find = (target: string) => document.querySelector<HTMLElement>(`[data-tour="${target}"]`);

export function Tour({ steps, onClose }: { steps: TourStep[]; onClose: () => void }) {
  const [shown, setShown] = useState<TourStep[] | null>(null);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const step = shown?.[i];

  const close = useCallback(() => {
    clearTour();
    onClose();
  }, [onClose]);

  // Đợi màn bên dưới vẽ xong rồi mới chọn bước: chỉ giữ bước có phần tử trên màn (chưa có danh mục thì bỏ bước danh mục).
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(steps.filter((s) => find(s.target))));
    return () => cancelAnimationFrame(id);
  }, [steps]);
  useEffect(() => {
    if (shown?.length === 0) close();
  }, [shown, close]);

  useLayoutEffect(() => {
    if (!step) return;
    const el = find(step.target);
    if (!el) return setRect(null);
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const measure = () => setRect(el.getBoundingClientRect());
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    // Màn và thẻ có hiệu ứng trồi lên (page-in, rise-in): đo lại khi hiệu ứng xong để lỗ khoét khớp vị trí cuối
    document.addEventListener('animationend', measure, true);
    return () => {
      document.removeEventListener('animationend', measure, true);
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [step]);

  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
    const on = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [i, close]);

  if (!shown || !step || !rect) return null;
  const last = i === shown.length - 1;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(320, vw - 32);
  const left = Math.min(Math.max(16, rect.left + rect.width / 2 - width / 2), vw - width - 16);
  const below = vh - rect.bottom > 210 || rect.top < 210;
  const place = below ? { top: Math.min(rect.bottom + PAD + GAP, vh - 200) } : { bottom: vh - rect.top + PAD + GAP };

  const hole = { x: rect.left - PAD, y: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 };

  return (
    <div className="fixed inset-0 z-50">
      {/* Lớp tối có khoét lỗ quanh phần tử; cũng chặn bấm vào màn bên dưới trong lúc xem hướng dẫn.
          SVG mask thay cho box-shadow 9999px vì Chrome vẽ bóng lớn như vậy nhạt hơn giá trị đặt. */}
      <svg aria-hidden className="absolute inset-0 h-full w-full">
        <defs>
          <mask id="tour-hole">
            <rect width="100%" height="100%" fill="white" />
            <rect {...hole} rx={16} fill="black" />
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="#24091A" fillOpacity={0.55} mask="url(#tour-hole)" />
        <rect {...hole} rx={16} fill="none" stroke="white" strokeWidth={2} />
      </svg>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        className="fade-in fixed rounded-well bg-white p-4 text-heading shadow-lift"
        style={{ left, width, ...place }}
      >
        <p className="num text-[12px] font-semibold text-primary">
          Hướng dẫn {i + 1}/{shown.length}
        </p>
        <h2 id="tour-title" className="mt-0.5 text-[16px] font-bold leading-snug">
          {step.title}
        </h2>
        <p id="tour-text" className="mt-1 text-[14px] leading-snug text-body">
          {step.text}
        </p>
        <div className="mt-3 flex items-center justify-between gap-2">
          {last ? (
            <span />
          ) : (
            <button onClick={close} className="min-h-[44px] rounded-well px-3 text-[14px] font-semibold text-body hover:bg-well">
              Bỏ qua
            </button>
          )}
          <div className="flex gap-2">
            {i > 0 && (
              <button
                onClick={() => setI((n) => n - 1)}
                className="min-h-[44px] rounded-well border border-line bg-white px-3 text-[14px] font-bold text-heading hover:border-primary/40"
              >
                Trước
              </button>
            )}
            <button
              ref={nextRef}
              onClick={() => (last ? close() : setI((n) => n + 1))}
              className="press min-h-[44px] rounded-well bg-primary px-4 text-[14px] font-bold text-white hover:bg-accent"
            >
              {last ? 'Bắt đầu dùng' : 'Tiếp'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
