import { useEffect, useRef } from 'react';
import type { Mood } from '@app/shared';
import { mountVi, PAD } from './engine';
import type { Activity } from './model';

/** Canvas của một con Ví 3D. Nạp lười cùng three.js; Vi.tsx lo nhãn trợ năng và bản dự phòng. */
export default function Vi3D({ mood, activity, size }: { mood: Mood; activity: Activity; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const handle = useRef<ReturnType<typeof mountVi> | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    handle.current = mountVi(ref.current, { mood, activity });
    return () => {
      handle.current?.destroy();
      handle.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    handle.current?.update({ mood, activity });
  }, [mood, activity]);

  // Canvas rộng hơn chỗ của Ví (PAD lần) để tay giơ cao và xu bay lên không bị cắt; Ví vẫn đúng cỡ `size`.
  const box = Math.round(size * PAD);
  const off = -(box - size) / 2;
  return (
    <>
      <span className="block" style={{ width: size, height: size }} />
      <canvas
        ref={ref}
        width={box}
        height={box}
        style={{ width: box, height: box, left: off, top: off }}
        className="pointer-events-none absolute"
        aria-hidden
      />
    </>
  );
}
