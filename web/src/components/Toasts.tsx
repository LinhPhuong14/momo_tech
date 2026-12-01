import { useCallback, useRef, useState } from 'react';
import { Icon } from './Icon';

export type ToastTone = 'info' | 'warn' | 'ok';
export interface ToastAction {
  label: string;
  onClick: () => void;
}
export interface ToastItem {
  id: number;
  text: string;
  tone: ToastTone;
  action?: ToastAction;
}
export type ToastFn = (text: string, tone?: ToastTone, action?: ToastAction) => void;

/**
 * Hàng toast tối đa 2 cái. `duration` cố định (demo dùng 4,2 s);
 * bỏ trống thì theo FLOW: 3 s cho info/ok, 5 s cho cảnh báo hoặc toast có nút.
 */
export function useToasts(duration?: number) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const toast = useCallback<ToastFn>(
    (text, tone = 'info', action) => {
      const id = ++nextId.current;
      setToasts((t) => [...t.slice(-1), { id, text, tone, action }]);
      const ms = duration ?? (action?.label === 'Hoàn tác' ? 10_000 : tone === 'warn' || action ? 5000 : 3000); // Hoàn tác xoá: 10 giây (QC 20 kịch bản, S17) // có nút (Hoàn tác, Xem gợi ý) thì giữ lâu hơn để kịp bấm
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
    },
    [duration],
  );
  const clear = useCallback(() => setToasts([]), []);
  return { toasts, toast, clear };
}

/** Mặc định nằm trong khung `relative` (app, demo); `fixed` bám theo màn hình cho trang cuộn (/auth). */
export function ToastStack({ toasts, onDismiss, fixed = false }: { toasts: ToastItem[]; onDismiss?: () => void; fixed?: boolean }) {
  const pos = fixed ? 'fixed inset-x-0 mx-auto max-w-[480px] px-3' : 'absolute inset-x-3';
  return (
    <div className={`pointer-events-none ${pos} top-[max(0.75rem,env(safe-area-inset-top))] z-50 flex flex-col gap-2`} role="status" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`sheet-in flex items-start gap-2 rounded-well px-4 py-3 text-[14px] font-semibold shadow-lift ${
            t.tone === 'warn' ? 'bg-heading text-white' : 'border border-line bg-white text-heading'
          }`}
        >
          {t.tone === 'ok' && <Icon name="check" size={18} className="mt-px text-success" />}
          <p className="min-w-0 flex-1">{t.text}</p>
          {t.action && (
            <button
              onClick={() => {
                t.action!.onClick();
                onDismiss?.();
              }}
              className={`pointer-events-auto -my-1 shrink-0 rounded-full px-3 py-1 text-[13px] font-bold ${
                t.tone === 'warn' ? 'bg-white text-primary' : 'bg-blush text-primary'
              }`}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
