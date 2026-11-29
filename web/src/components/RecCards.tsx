import { formatVND, type RecommendationCard } from '@app/shared';
import { Icon } from './Icon';

/**
 * T35 — card gợi ý 120×170, carousel hiện ~2,5 card. Click → tab mới, giữ nguyên tab app.
 * Combo (FLOW 5.5) không vào carousel mà nằm full-width dưới câu trả lời.
 */
export function RecCarousel({ cards }: { cards: RecommendationCard[] }) {
  const combos = cards.filter((c) => c.type === 'combo');
  const singles = cards.filter((c) => c.type !== 'combo');
  return (
    <>
      {combos.map((c) => (
        <ComboCard key={c.id} card={c} />
      ))}
      {singles.length > 0 && (
        <div className="-mx-1 mt-2 flex snap-x gap-2 overflow-x-auto px-1 pb-1">
          {singles.map((c) => (
            <RecCard key={c.id} card={c} />
          ))}
        </div>
      )}
    </>
  );
}

export function RecCard({ card }: { card: RecommendationCard }) {
  return (
    <a
      href={card.deeplink}
      target="_blank"
      rel="noopener noreferrer"
      className="relative flex h-[170px] w-[120px] shrink-0 snap-start flex-col overflow-hidden rounded-xl bg-white shadow-sm"
    >
      <div className="h-[55%] w-full bg-page" style={{ backgroundImage: `url(${card.thumbnail_url})`, backgroundSize: 'cover' }} />
      <span className="absolute right-1 top-1 rounded bg-white/90 px-1 text-[10px] font-semibold text-ink">{card.platform}</span>
      <div className="flex flex-1 flex-col justify-between p-2">
        <p className="line-clamp-2 text-xs font-semibold leading-tight">{card.name}</p>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-primary">{card.price_display}</span>
          <span className="text-[10px] text-muted">Xem</span>
        </div>
      </div>
    </a>
  );
}

/** Combo đi chợ (US-04 rule 6): từng món có link riêng, tổng tiền, và "Xem tất cả trên <nền tảng>" (spec US-04 Screen elements). */
export function ComboCard({ card }: { card: RecommendationCard }) {
  return (
    <div className="mt-2 w-full max-w-[360px] rounded-well border border-line bg-white p-3 shadow-panel">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] font-bold leading-snug text-heading">{card.name}</p>
        {card.tag && <span className="shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-[11.5px] font-semibold text-success">{card.tag}</span>}
      </div>
      <ul className="mt-1.5 divide-y divide-line">
        {card.combo_items?.map((i) => (
          <li key={i.name} className="flex items-center justify-between gap-2 py-1.5 text-[14px]">
            <a
              href={i.deeplink}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${i.name}, ${formatVND(i.price)}, xem trên ${card.platform} (mở tab mới)`}
              className="min-w-0 truncate text-heading underline decoration-primary/30 underline-offset-2 hover:text-primary"
            >
              {i.name}
            </a>
            <span className="num shrink-0 text-body">{formatVND(i.price)}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-baseline justify-between border-t border-line pt-2">
        <span className="text-[13px] font-semibold text-body">Tổng</span>
        <span className="num text-[17px] font-extrabold text-primary">{card.price_display}</span>
      </div>
      <a
        href={card.deeplink}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-well bg-primary text-[15px] font-bold text-white transition-colors hover:bg-accent"
      >
        Xem tất cả trên {card.platform} <Icon name="external" size={16} />
        <span className="sr-only">(mở tab mới)</span>
      </a>
      <p className="mt-2 text-[11.5px] leading-snug text-body">Giá chỉ mang tính tham khảo, có thể thay đổi trên ứng dụng bên thứ ba.</p>
    </div>
  );
}
