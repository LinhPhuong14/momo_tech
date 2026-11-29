import { Vi } from './Vi';

/** Đang tải / lỗi tải cho một màn: Ví ở giữa, có nút thử lại khi lỗi. */
export function LoadState({ error, onRetry, what = 'dữ liệu' }: { error: string | null; onRetry: () => void; what?: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-8 py-12 text-center">
      <Vi mood={error ? 'worried' : 'calm'} size={104} />
      {error ? (
        <>
          <p className="mt-4 text-[17px] font-bold">Chưa tải được {what}</p>
          <p className="mt-1 text-[14px] text-body">{error}</p>
          <button onClick={onRetry} className="press mt-6 min-h-[44px] rounded-well bg-primary px-5 text-[15px] font-bold text-white hover:bg-accent">
            Thử lại
          </button>
        </>
      ) : (
        <p className="mt-4 text-[17px] font-bold">Ví đang mở sổ…</p>
      )}
    </div>
  );
}
