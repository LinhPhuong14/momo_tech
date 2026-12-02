import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { WRAPPED_MIN_DAYS, type WrappedCard, type WrappedResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from '../components/Icon';
import { shareWrapped } from '../components/wrappedImage';
import { SCENE_BG, WrappedMotifs, type WrappedScene } from '../components/WrappedMotifs';
import { navigate, useLocation } from '../router';

const monthText = (m: string) => `tháng ${Number(m.slice(5, 7))}/${m.slice(0, 4)}`;

/**
 * /wrapped?month=YYYY-MM: tổng kết tháng dạng thẻ. Chuyển thẻ bằng chạm nửa trái/phải, nút mũi tên hoặc phím ← →;
 * không tự chạy để người đọc chậm vẫn kịp. Thẻ cuối có nút lưu ảnh chia sẻ (chỉ phần trăm, không số tiền).
 */
export function Wrapped() {
  const { query } = useLocation();
  const { toast } = useApp();
  const month = query.get('month') ?? undefined;
  const [data, setData] = useState<WrappedResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .wrapped(month)
      .then((r) => alive && setData(r))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [month]);

  const total = data?.available ? data.cards.length + 2 : 1;
  const go = useCallback((d: number) => setI((x) => Math.max(0, Math.min(total - 1, x + d))), [total]);
  const close = () => navigate('/dashboard');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') navigate('/dashboard');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  async function share() {
    if (!data?.share) return;
    setBusy(true);
    try {
      const r = await shareWrapped(data.share);
      if (r === 'downloaded') toast('Đã lưu ảnh tổng kết', 'ok');
    } catch (e) {
      toast((e as Error).message, 'warn');
    } finally {
      setBusy(false);
    }
  }

  let slide: ReactNode;
  if (error) slide = <Message title="Chưa tải được tổng kết" body={error} />;
  else if (!data) slide = <Message title="Ví đang tổng kết…" body="" />;
  else if (!data.available)
    slide = (
      <Message
        title={`Chưa có tổng kết ${monthText(data.month)}`}
        body={
          data.reason === 'not_ended'
            ? 'Tháng này chưa kết thúc. Tổng kết sẽ có vào ngày đầu tháng sau.'
            : `Cần ít nhất ${WRAPPED_MIN_DAYS} ngày có ghi chi tiêu để tổng kết; tháng này có ${data.active_days} ngày.`
        }
      />
    );
  else if (i === 0)
    slide = (
      <div className="text-center">
        <p className="text-[15px] font-semibold text-white/80">Tổng kết {monthText(data.month)}</p>
        <h1 className="mt-3 text-balance text-[40px] font-extrabold leading-[1.1] tracking-[-0.03em]">Tháng của bạn với Ví Nhỏ</h1>
        <p className="num mx-auto mt-5 max-w-[30ch] text-balance text-[16px] leading-relaxed text-white/85">
          {data.active_days} ngày có ghi chi tiêu, gói lại trong {data.cards.length} con số.
        </p>
      </div>
    );
  else if (i <= data.cards.length) slide = <Card c={data.cards[i - 1]!} />;
  else
    slide = (
      <div className="text-center">
        <h2 className="text-[30px] font-extrabold leading-tight tracking-[-0.02em]">Lưu lại tháng này</h2>
        <p className="mx-auto mt-3 max-w-[32ch] text-[15px] leading-relaxed text-white/85">Ảnh chỉ có phần trăm và số ngày, không có số tiền hay tên của bạn.</p>
        <button
          onClick={share}
          disabled={busy}
          className="press mt-6 inline-flex min-h-[52px] w-full max-w-[320px] items-center justify-center gap-2 rounded-full bg-white px-6 text-[16px] font-bold text-primary shadow-lift disabled:opacity-70"
        >
          <Icon name="download" size={20} /> {busy ? 'Đang tạo ảnh…' : 'Lưu ảnh chia sẻ'}
        </button>
        <button onClick={close} className="mt-2 min-h-[48px] w-full max-w-[320px] rounded-full text-[15px] font-semibold text-white/90 hover:bg-white/10">
          Về Tổng quan
        </button>
      </div>
    );

  const scene: WrappedScene = !data?.available || i === 0 ? 'intro' : i <= data.cards.length ? data.cards[i - 1]!.kind : 'outro';

  return (
    <div className="relative flex h-full flex-col overflow-hidden text-white" style={{ background: SCENE_BG[scene] }}>
      <WrappedMotifs scene={scene} />
      <div className="relative z-10 px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {total > 1 && (
          <div className="flex gap-1" aria-hidden>
            {Array.from({ length: total }, (_, k) => (
              <span key={k} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
                <span className={`block h-full rounded-full bg-white transition-[width] duration-300 ${k <= i ? 'w-full' : 'w-0'}`} />
              </span>
            ))}
          </div>
        )}
        <div className="mt-2 flex items-center justify-between">
          <p className="text-[13px] font-semibold text-white/80" aria-live="polite">
            {total > 1 ? `${i + 1}/${total}` : ''}
          </p>
          <button onClick={close} aria-label="Đóng tổng kết" className="-mr-2 grid h-11 w-11 place-items-center rounded-full hover:bg-white/10">
            <Icon name="x" size={22} />
          </button>
        </div>
      </div>

      <div key={i} className="page-in relative z-0 flex flex-1 items-center justify-center px-7 pb-24">
        {slide}
      </div>

      {total > 1 && (
        <>
          {/* Vùng chạm lớn cho điện thoại; trên bàn phím dùng ← → */}
          <button aria-hidden tabIndex={-1} onClick={() => go(-1)} disabled={i === 0} className="absolute bottom-24 left-0 top-24 w-1/3 cursor-w-resize disabled:cursor-default" />
          {/* Hai vùng chạm trên chỉ cho ngón tay; trình đọc màn hình và bàn phím dùng hai nút có tên bên dưới (NT-007) */}
          <button
            aria-hidden
            tabIndex={-1}
            onClick={() => go(1)}
            disabled={i === total - 1}
            className={`absolute bottom-24 right-0 top-24 w-1/3 cursor-e-resize disabled:cursor-default ${i === total - 1 ? 'pointer-events-none' : ''}`}
          />
          <div className="absolute inset-x-0 bottom-0 z-10 flex justify-between px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <button onClick={() => go(-1)} disabled={i === 0} aria-label="Thẻ trước" className="grid h-12 w-12 place-items-center rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-0">
              <Icon name="chevron-left" size={22} />
            </button>
            <button onClick={() => go(1)} disabled={i === total - 1} aria-label="Thẻ sau" className="grid h-12 w-12 place-items-center rounded-full bg-white text-primary shadow-lift disabled:opacity-0">
              <Icon name="chevron-right" size={22} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Card({ c }: { c: WrappedCard }) {
  return (
    <div className="relative w-full text-center">
      {/* Con số khổng lồ viền mảnh phía sau: nhịp "wrapped", chỉ trang trí; giá trị dài ("1 ngày") thì bỏ cho đỡ rối */}
      {c.value.length <= 4 && (
        <span
          aria-hidden
          className="num pointer-events-none absolute left-1/2 top-1/2 -z-10 -translate-x-1/2 -translate-y-[62%] select-none whitespace-nowrap text-[150px] font-extrabold leading-none tracking-[-0.05em] text-transparent [-webkit-text-stroke:2px_rgba(255,255,255,0.13)]"
        >
          {c.value}
        </span>
      )}
      <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-white/15">
        <Icon name={c.icon} size={26} />
      </span>
      <p className="mt-5 text-[15px] font-semibold text-white/80">{c.title}</p>
      <p className="num mt-1 text-[64px] font-extrabold leading-none tracking-[-0.04em] text-gold">{c.value}</p>
      <p className="mt-3 text-[18px] font-bold">{c.detail}</p>
      <p className="mx-auto mt-6 max-w-[32ch] rounded-panel bg-white/10 px-5 py-4 text-[15px] leading-relaxed text-white/90">{c.line}</p>
    </div>
  );
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className="text-center">
      <h1 className="text-[24px] font-extrabold leading-tight">{title}</h1>
      {body && <p className="mx-auto mt-2 max-w-[32ch] text-[15px] leading-relaxed text-white/85">{body}</p>}
    </div>
  );
}
