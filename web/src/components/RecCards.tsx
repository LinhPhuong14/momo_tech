import { formatVND, type RecommendationCard } from '@app/shared';

/** T35 — card gợi ý 120×170, carousel hiện ~2,5 card. Click → tab mới, giữ nguyên tab app. */
export function RecCarousel({ cards }: { cards: RecommendationCard[] }) {
  return (
    <div className="-mx-1 mt-2 flex snap-x gap-2 overflow-x-auto px-1 pb-1">
      {cards.map((c) => (c.type === 'combo' ? <ComboCard key={c.id} card={c} /> : <RecCard key={c.id} card={c} />))}
    </div>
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

export function ComboCard({ card }: { card: RecommendationCard }) {
  return (
    <div className="w-[260px] shrink-0 snap-start rounded-xl bg-white p-3 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">{card.name}</p>
        {card.tag && <span className="rounded bg-success/10 px-1 text-[10px] text-success">{card.tag}</span>}
      </div>
      <ul className="mt-2 space-y-1">
        {card.combo_items?.map((i) => (
          <li key={i.name} className="flex justify-between text-xs">
            <a href={i.deeplink} target="_blank" rel="noopener noreferrer" className="underline">
              {i.name}
            </a>
            <span>{formatVND(i.price)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-right text-sm font-semibold text-primary">Tổng {card.price_display}</p>
      <p className="mt-1 text-[10px] text-muted">Giá chỉ mang tính tham khảo, có thể thay đổi trên ứng dụng bên thứ ba.</p>
    </div>
  );
}
