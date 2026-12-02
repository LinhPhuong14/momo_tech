/** Bộ icon vẽ tay, lưới 24, nét 1.8, đầu tròn. Tên khớp `CategoryBudgetView.icon` của API. */
const PATHS: Record<string, string> = {
  utensils: 'M7 3v7a2 2 0 0 0 2 2v9M11 3v7a2 2 0 0 1-2 2M9 3v6M17 21V3c-2 1.5-3 4-3 7 0 2 1 3 3 3',
  car: 'M5 16h14M6.5 16v2.5M17.5 16v2.5M4 16v-3.5L6 7.5A2 2 0 0 1 7.9 6h8.2a2 2 0 0 1 1.9 1.5l2 5V16M4.5 12.5h15M7.5 13.5h.01M16.5 13.5h.01',
  'shopping-bag': 'M5 8h14l-1 12.2a1 1 0 0 1-1 .8H7a1 1 0 0 1-1-.8L5 8ZM9 10V7a3 3 0 0 1 6 0v3',
  film: 'M4 5h16v14H4zM4 9h16M4 15h16M8 5v14M16 5v14',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3ZM9 8h6M9 12h6M9 16h3',
  'more-horizontal': 'M6 12h.01M12 12h.01M18 12h.01',
  plus: 'M12 5v14M5 12h14',
  home: 'M4 11 12 4l8 7M6 9.5V20h4.5v-5h3v5H18V9.5',
  chat: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16ZM10 20.5a2 2 0 0 0 4 0',
  'arrow-right': 'M5 12h14M13 6l6 6-6 6',
  play: 'M8 5.5v13l10.5-6.5Z',
  'arrow-left': 'M19 12H5M11 6l-6 6 6 6',
  check: 'M5 12.5 10 17l9-10',
  x: 'M6 6l12 12M18 6 6 18',
  shield: 'M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3ZM9 12l2 2 4-4',
  refresh: 'M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14c2 .8 3 3 3 6',
  'chevron-down': 'M6 9l6 6 6-6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z',
  edit: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4',
  'chevron-left': 'M15 6l-6 6 6 6',
  'chevron-right': 'M9 6l6 6-6 6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  tag: 'M3 12V4h8l10 10-8 8L3 12ZM7.5 8h.01',
  flame: 'M12 21c4 0 7-2.7 7-6.5 0-3-2-5.5-4-7.5 0 2.5-1.5 4-3 4 0-3-1.5-6-4-8 0 4-5 6.5-5 11.5C3 18.3 7 21 12 21Z',
  transfer: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4',
  send: 'M4 12 20 4l-6 16-3-7-7-1Z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6',
  'mic-off': 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6M4 4l16 16',
  volume: 'M4 9v6h4l5 4V5L8 9H4ZM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12',
  'volume-off': 'M4 9v6h4l5 4V5L8 9H4ZM17 9l4 6M21 9l-4 6',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0V4ZM8 6H4.5v1.5A3.5 3.5 0 0 0 8 11M16 6h3.5v1.5A3.5 3.5 0 0 1 16 11M12 13v4M8.5 20h7M10 17h4v3h-4z',
  bank: 'M3 9.5 12 4l9 5.5M5 10.5v7M9.5 10.5v7M14.5 10.5v7M19 10.5v7M3.5 20h17',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.5V12l3 2',
  trend: 'M4 17.5l5-5.5 3.5 3L20 6.5M15 6.5h5v5',
  wifi: 'M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01',
  paw: 'M12 13.5c-2.8 0-5 2.4-5 4.4 0 1.4 1.1 2.3 2.5 2.3.9 0 1.6-.5 2.5-.5s1.6.5 2.5.5c1.4 0 2.5-.9 2.5-2.3 0-2-2.2-4.4-5-4.4ZM4.8 10.8a1.4 1.8 0 1 0 2.8 0a1.4 1.8 0 1 0-2.8 0M16.4 10.8a1.4 1.8 0 1 0 2.8 0a1.4 1.8 0 1 0-2.8 0M8.2 6.6a1.4 1.8 0 1 0 2.8 0a1.4 1.8 0 1 0-2.8 0M13 6.6a1.4 1.8 0 1 0 2.8 0a1.4 1.8 0 1 0-2.8 0',
  gift: 'M4 9h16v4H4zM5.5 13v7h13v-7M12 9v11M12 9C10.5 5.5 7 5.2 7 7.3 7 8.6 9 9 12 9ZM12 9c1.5-3.5 5-3.8 5-1.7C17 8.6 15 9 12 9Z',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z',
  book: 'M5 5.5A1.5 1.5 0 0 1 6.5 4H19v14H6.5A1.5 1.5 0 0 0 5 19.5v-14ZM5 19.5A1.5 1.5 0 0 0 6.5 21H19M9 8h6',
  coffee: 'M5 9h11v4.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V9ZM16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8 4.5c0 1 1 1 1 2M11.5 4.5c0 1 1 1 1 2',
  settings: 'M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4',
  gear: 'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6ZM10.6 3.5h2.8l.4 2.3 1.6.9 2.2-.8 1.4 2.4-1.8 1.5v1.8l1.8 1.5-1.4 2.4-2.2-.8-1.6.9-.4 2.3h-2.8l-.4-2.3-1.6-.9-2.2.8-1.4-2.4 1.8-1.5v-1.8L4.6 8.3 6 5.9l2.2.8 1.6-.9.4-2.3Z',
  logout: 'M10 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M15 8l4 4-4 4M19 12H9',
  upload: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5',
  download: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5',
  calendar: 'M5 6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.5v-12ZM5 10h14M9 3.5v3M15 3.5v3M9 14h.01M12 14h.01M15 14h.01',
};

/**
 * Lớp tô hai tông (duotone): mảng màu nhạt cùng màu nét, nằm dưới nét vẽ. Chỉ icon có hình khối mới có lớp này;
 * icon chỉ có đường (cộng, mũi tên, chevron) giữ nét đơn cho gọn.
 */
const FILLS: Record<string, string> = {
  bank: 'M3 9.5 12 4l9 5.5v1H3Z',
  utensils: 'M17 21V3c-2 1.5-3 4-3 7 0 2 1 3 3 3Z',
  car: 'M4 16v-3.5L6 7.5A2 2 0 0 1 7.9 6h8.2a2 2 0 0 1 1.9 1.5l2 5V16Z',
  'shopping-bag': 'M5 8h14l-1 12.2a1 1 0 0 1-1 .8H7a1 1 0 0 1-1-.8Z',
  film: 'M4 5h16v14H4Z',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2Z',
  home: 'M6 9.5 12 4.5l6 5V20h-4.5v-5h-3v5H6Z',
  chat: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z',
  shield: 'M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6Z',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6Z',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z',
  tag: 'M3 12V4h8l10 10-8 8Z',
  flame: 'M12 21c4 0 7-2.7 7-6.5 0-3-2-5.5-4-7.5 0 2.5-1.5 4-3 4 0-3-1.5-6-4-8 0 4-5 6.5-5 11.5C3 18.3 7 21 12 21Z',
  send: 'M4 12 20 4l-6 16-3-7Z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z',
  volume: 'M4 9v6h4l5 4V5L8 9H4Z',
  lock: 'M6 11h12v9H6Z',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0Z',
  paw: 'M12 13.5c-2.8 0-5 2.4-5 4.4 0 1.4 1.1 2.3 2.5 2.3.9 0 1.6-.5 2.5-.5s1.6.5 2.5.5c1.4 0 2.5-.9 2.5-2.3 0-2-2.2-4.4-5-4.4Z',
  gift: 'M4 9h16v4H4ZM5.5 13h13v7h-13Z',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z',
  book: 'M6.5 4H19v14H6.5A1.5 1.5 0 0 0 5 19.5v-14A1.5 1.5 0 0 1 6.5 4Z',
  coffee: 'M5 9h11v4.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5Z',
  edit: 'M4 20h4L19 9l-4-4L4 16Z',
  play: 'M8 5.5v13l10.5-6.5Z',
  calendar: 'M6.5 5h11A1.5 1.5 0 0 1 19 6.5V10H5V6.5A1.5 1.5 0 0 1 6.5 5Z',
};

export type IconName = keyof typeof PATHS;

/**
 * `animate`: icon cử động nhẹ (mỗi icon một kiểu, xem `index.css` · Icon motion) khi phần tử cha có class `press`
 * được rê chuột, đang được chọn (`aria-current`, `aria-selected`) hoặc vừa xuất hiện với `.ico-pop`. Mặc định bật;
 * giảm chuyển động thì đứng yên. `duo = false` tắt lớp tô hai tông.
 */
export function Icon({ name, size = 20, className = '', label, duo = true }: { name: string; size?: number; className?: string; label?: string; duo?: boolean }) {
  const d = PATHS[name] ?? PATHS['more-horizontal'];
  const fill = duo ? FILLS[name] : undefined;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.45}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-icon={name}
      className={`ico shrink-0 overflow-visible ${className}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <g className="ico-g">
        {fill && <path d={fill} fill="currentColor" fillOpacity={0.2} stroke="none" />}
        <path d={d} />
      </g>
    </svg>
  );
}
