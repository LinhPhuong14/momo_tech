/**
 * Nhớ trên máy những khoản chi được ghi bằng giọng nói (hoặc ảnh), để Lịch sử giao dịch gắn nhãn cho chúng.
 * Chỉ lưu id giao dịch (tối đa 300 id gần nhất), không lưu nội dung câu nói.
 */
export type CaptureSource = 'voice' | 'text' | 'photo';
const KEY = 'vi.captureTx';
const MAX = 300;

function read(): Record<string, CaptureSource> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, CaptureSource>;
  } catch {
    return {};
  }
}

export function rememberCapture(ids: string[], source: CaptureSource): void {
  const cur = read();
  for (const id of ids) cur[id] = source;
  const entries = Object.entries(cur).slice(-MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* chế độ riêng tư: bỏ qua */
  }
}

export function captureSourceOf(id: string): CaptureSource | null {
  return read()[id] ?? null;
}
