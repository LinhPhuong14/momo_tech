import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatVND, type StreakTodayTip } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { ChatPage } from '../pages/ChatPage';
import { navigate, useBackToClose } from '../router';
import { reallocationHref } from '../app/links';
import { Icon } from './Icon';

/** Ngày theo giờ VN: đổi ngày thì thẻ tải lại. */
const tipDay = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

const TONE: Record<StreakTodayTip['status'], { box: string; ink: string; icon: string; label: string }> = {
  on_track: { box: 'bg-success/[0.12]', ink: 'text-successink', icon: 'check', label: 'Đang trong mức' },
  at_limit: { box: 'bg-warning/15', ink: 'text-warnink', icon: 'bell', label: 'Sát mức' },
  over: { box: 'bg-danger/10', ink: 'text-dangerink', icon: 'flame', label: 'Đã quá mức' },
  no_goal: { box: 'bg-well', ink: 'text-body', icon: 'calendar', label: 'Chưa có mức' },
};

/**
 * Thẻ "Làm sao để đạt streak hôm nay" trên Thử thách tuần (Linh 02/12): tóm tắt mức / đã chi / còn lại, 1 tới 2 việc làm
 * ngay, và nút "Hỏi thêm trợ lý" mở trợ lý trong bảng trượt với câu hỏi gửi sẵn. Số liệu lấy từ GET /streak/today-tip,
 * cùng nguồn với câu trả lời trong chat nên hai nơi không lệch nhau.
 */
export function StreakTipCard({ extra }: { extra?: ReactNode }) {
  const { dash, streak } = useApp();
  const [tip, setTip] = useState<StreakTodayTip | null>(null);
  const [failed, setFailed] = useState(false);
  const [chat, setChat] = useState(false);
  const load = useCallback(() => {
    api.streakTodayTip().then(
      (t) => {
        setTip(t);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, []);
  // Tải lại khi số liệu đổi (vừa thêm khoản chi, sửa mức ngày) hoặc sang ngày mới
  useEffect(load, [load, dash, streak?.today_spent, streak?.daily_goal, tipDay()]);

  if (!tip) {
    return failed ? (
      <section className="rounded-panel bg-white p-5 shadow-panel">
        <p className="text-[14px] text-body">Chưa tải được gợi ý hôm nay.</p>
        <button onClick={load} className="press mt-2 min-h-[40px] rounded-full bg-blush px-4 text-[13.5px] font-semibold text-primary">
          Thử lại
        </button>
      </section>
    ) : null;
  }
  const t = TONE[tip.status];
  return (
    <>
      <section className="rounded-panel bg-white p-5 shadow-panel" aria-labelledby="tip-h">
        <div className="flex items-center justify-between gap-2">
          <h2 id="tip-h" className="text-[15px] font-bold">
            {tip.ask}
          </h2>
        </div>
        <div className={`mt-3 flex items-start gap-3 rounded-well px-3.5 py-3 ${t.box}`}>
          <span className={`mt-0.5 shrink-0 ${t.ink}`}>
            <Icon name={t.icon} size={20} />
          </span>
          <div className="min-w-0">
            <p className={`text-[12px] font-semibold ${t.ink}`}>{t.label}</p>
            <p className="num text-[15px] font-bold leading-snug text-heading">{tip.headline}</p>
          </div>
        </div>
        {tip.goal !== null && (
          <dl className="num mt-3 grid grid-cols-3 gap-2 text-center">
            <Stat k="Mức hôm nay" v={formatVND(tip.goal)} />
            <Stat k="Đã chi" v={formatVND(tip.spent)} />
            <Stat k={tip.left !== null && tip.left < 0 ? 'Quá mức' : 'Còn lại'} v={formatVND(Math.abs(tip.left ?? 0))} tone={tip.left !== null && tip.left < 0 ? 'text-dangerink' : 'text-heading'} />
          </dl>
        )}
        {extra}
        {tip.tips.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {tip.tips.map((x) => (
              <li key={x} className="flex items-start gap-2 text-[14px] leading-snug text-heading">
                <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                {x}
              </li>
            ))}
          </ul>
        )}
        {tip.tomorrow_goal !== null && tip.status === 'over' && <p className="num mt-2 text-[13px] text-body">Mức ngày mai: {formatVND(tip.tomorrow_goal)}.</p>}
        <button
          type="button"
          onClick={() => setChat(true)}
          className="press mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent"
        >
          <Icon name="chat" size={18} /> Hỏi thêm trợ lý
        </button>
      </section>
      {chat && <ChatSheet ask={tip.ask} onClose={() => setChat(false)} />}
    </>
  );
}

function Stat({ k, v, tone = 'text-heading' }: { k: string; v: string; tone?: string }) {
  return (
    <div className="rounded-well bg-well px-2 py-2">
      <dt className="text-[12px] text-body">{k}</dt>
      <dd className={`text-[14px] font-bold ${tone}`}>{v}</dd>
    </div>
  );
}

/** Trợ lý trong bảng trượt lên trên Thử thách tuần; câu hỏi gửi sẵn một lần. Esc, nút Đóng hay Quay lại đều đóng bảng. */
function ChatSheet({ ask, onClose }: { ask: string; onClose: () => void }) {
  const { mood, refresh } = useApp();
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  useBackToClose(onClose);
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <button aria-label="Đóng" onClick={onClose} className="fade-in absolute inset-0 bg-heading/40" />
      <div role="dialog" aria-modal="true" aria-label="Trợ lý Ví" className="sheet-in relative flex h-[90%] flex-col overflow-hidden rounded-t-[24px] bg-canvas">
        <div className="relative flex h-11 shrink-0 items-center justify-center border-b border-line/60 bg-white">
          <span className="h-1 w-10 rounded-full bg-line" aria-hidden />
          <button onClick={onClose} aria-label="Đóng trợ lý" className="absolute right-2 top-1 grid h-9 w-9 place-items-center rounded-full hover:bg-well">
            <Icon name="x" size={20} />
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <ChatPage embedded ask={ask} mood={mood?.mood ?? 'calm'} onBudgetChanged={() => void refresh()} onSuggest={(c) => navigate(reallocationHref(c))} />
        </div>
      </div>
    </div>
  );
}
