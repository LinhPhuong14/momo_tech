/** 1234567 → "1.234.567đ" (chuẩn hiển thị duy nhất của app). */
export function formatVND(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.round(Math.abs(amount));
  return `${sign}${abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

/** 0,365 → "36,5%", 0,2 → "20%": làm tròn một chữ số thập phân, dấu phẩy thập phân kiểu Việt. */
export function formatPercent(fraction: number): string {
  const v = Math.round(fraction * 1000) / 10;
  return `${v.toString().replace('.', ',')}%`;
}

/** 150000 → "150k", 1200000 → "1,2tr" (dùng cho nhãn ngắn). */
export function formatShortVND(amount: number): string {
  if (amount >= 1_000_000) {
    const v = Math.round((amount / 1_000_000) * 10) / 10;
    return `${v.toString().replace('.', ',')}tr`;
  }
  if (amount >= 1000) return `${Math.round(amount / 1000)}k`;
  return `${amount}đ`;
}
