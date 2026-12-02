import { useCallback, useEffect, useState } from 'react';
import type { BudgetResponse, BudgetUpsertItem } from '@app/shared';
import { api, ApiRequestError } from '../api';
import { useApp } from '../app/AppContext';
import { HOME_ROUTE } from '../app/routes';
import { APP_NAME } from '../components/Budget';
import { BudgetForm } from '../components/BudgetForm';
import { CsvImport } from '../components/CsvImport';
import { Icon } from '../components/Icon';
import { queueTour } from '../components/Tour';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { Vi } from '../components/Vi';
import { monthSlash } from '../demo/time';
import { navigate } from '../router';
import { CopiedNote } from './BudgetSetup';

type Step = 1 | 2 | 3;

/**
 * /onboarding: FLOW 1.4, wizard 3 bước: chào → ngân sách từng danh mục (lưu ngay khi qua bước) → giao dịch.
 * Bước 3: A nhập file CSV (xem trước 5 dòng), B dùng dữ liệu mẫu, C bỏ qua. Xong thì Tổng quan hiện 4 tooltip hướng dẫn.
 */
const STEP_KEY = 'vi.onboarding.step';
const DRAFT_KEY = 'vi.onboarding.budget';

export function Onboarding() {
  const { user, refresh, toast, flash } = useApp();
  // Bước đang làm và số đang nhập giữ qua lần tải lại trang (QC vòng 5, R5-1067/1068)
  const [step, setStepRaw] = useState<Step>(() => {
    const v = Number(sessionStorage.getItem(STEP_KEY));
    return v === 2 || v === 3 ? (v as Step) : 1;
  });
  useEffect(() => {
    document.title = `Bước ${step}/3: ${step === 1 ? 'Bắt đầu' : step === 2 ? 'Ngân sách' : 'Giao dịch'} | ${APP_NAME}`;
  }, [step]);

  const setStep = (v: Step | ((s: Step) => Step)) =>
    setStepRaw((s) => {
      const next = typeof v === 'function' ? v(s) : v;
      try {
        sessionStorage.setItem(STEP_KEY, String(next));
      } catch {
        /* bỏ qua */
      }
      return next;
    });
  const [budget, setBudget] = useState<BudgetResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'seed' | null>(null);
  const [csv, setCsv] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setBudget(await api.budget());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const finish = () => {
    sessionStorage.removeItem(STEP_KEY);
    sessionStorage.removeItem(DRAFT_KEY);
    queueTour(); // Tổng quan lần đầu: tutorial tooltip (FLOW 1.4)
    flash(`Thiết lập xong! Chào mừng bạn đến ${APP_NAME} 🎉`, 'ok');
    navigate(HOME_ROUTE, { replace: true });
  };

  async function saveBudget(items: BudgetUpsertItem[]) {
    if (!budget) return;
    setBusy('save');
    try {
      setBudget(await api.saveBudget({ month: budget.month, items }));
      await refresh();
      setStep(3);
    } catch (e) {
      toast(`Chưa lưu được ngân sách. ${(e as Error).message}`, 'warn'); // giữ nguyên form (FLOW 1.4)
    } finally {
      setBusy(null);
    }
  }

  async function addSample() {
    setBusy('seed');
    try {
      await api.seedDemo();
    } catch (e) {
      // 409: tháng này đã có giao dịch → vào thẳng Tổng quan
      if (!(e instanceof ApiRequestError && e.status === 409)) {
        setBusy(null);
        return toast(`Chưa thêm được dữ liệu mẫu. ${(e as Error).message}`, 'warn');
      }
    }
    await refresh();
    finish();
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={step === 1 ? 'Bắt đầu' : step === 2 ? 'Ngân sách' : 'Giao dịch'}
        onBack={step > 1 && busy === null ? () => (csv ? setCsv(false) : setStep((s) => (s - 1) as Step)) : undefined}
        aside={<Progress step={step} />}
      />

      {step === 1 && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 text-center">
            <Vi mood="calm" size={132} />
            <p className="mt-5 text-[15px] font-semibold text-primary">Chào {user?.name ?? 'bạn'}, mình là Ví</p>
            <h2 className="text-balance mt-2 text-[26px] font-bold leading-tight tracking-[-0.03em]">Bắt đầu kiểm soát chi tiêu: thiết lập ngân sách tháng này</h2>
            <p className="mt-3 max-w-[34ch] text-[15px] leading-[1.6] text-body">
              Chọn số tiền bạn muốn chi cho từng mục (ăn uống, di chuyển...). Khi một mục sắp hết, Ví sẽ nhắc và gợi ý lấy bớt tiền từ mục khác.
            </p>
          </div>
          <div className="border-t border-line bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            <button
              onClick={() => setStep(2)}
              className="press inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
            >
              Bắt đầu <Icon name="arrow-right" size={18} />
            </button>
          </div>
        </div>
      )}

      {step === 2 &&
        (budget ? (
          <BudgetForm
            key={budget.month}
            items={budget.items}
            busy={busy === 'save'}
            submitLabel="Tiếp theo →"
            draftKey={DRAFT_KEY}
            onSubmit={(items) => void saveBudget(items)}
            intro={
              <>
                <h2 className="text-[20px] font-bold tracking-[-0.02em]">Ngân sách tháng {monthSlash(budget.month)}</h2>
                <p className="mb-3 mt-1 text-[14px] text-body">Ghi số tiền bạn định chi cho từng mục, rồi chọn mục nào được lấy bớt tiền trước khi cần.</p>
                {budget.copiedFrom && <CopiedNote from={budget.copiedFrom} />}
              </>
            }
          />
        ) : (
          <LoadState error={error} onRetry={() => void load()} what="ngân sách" />
        ))}

      {step === 3 && csv && budget && (
        <div className="flex-1 overflow-y-auto px-4 pb-8 pt-4">
          <CsvImport
            month={budget.month}
            categories={budget.items}
            onCancel={() => setCsv(false)}
            onImported={async () => {
              await refresh();
              finish();
            }}
          />
        </div>
      )}

      {step === 3 && !csv && (
        <div className="flex-1 overflow-y-auto px-4 pb-8 pt-4">
          <h2 className="text-[20px] font-bold tracking-[-0.02em]">Thêm khoản chi tháng này</h2>
          <p className="mt-1 text-[14px] text-body">Ngân sách đã lưu. Chọn cách bắt đầu sổ chi tiêu:</p>
          <div className="mt-4 space-y-3">
            <Choice
              icon="upload"
              title="Nhập từ file Excel (.csv)"
              text="Đưa bảng chi tiêu bạn đang có vào Ví (file .csv, lưu được từ Excel). Bạn xem trước 5 dòng đầu rồi mới nhập. Có file mẫu để tải về."
              disabled={busy !== null || !budget}
              onClick={() => setCsv(true)}
            />
            <Choice
              icon="refresh"
              title="Dùng dữ liệu mẫu"
              text="Thêm vài khoản chi mẫu theo ngân sách vừa đặt, có ghi chú “Dữ liệu mẫu”. Hợp để xem thử Ví hoạt động."
              busy={busy === 'seed'}
              disabled={busy !== null}
              onClick={() => void addSample()}
              strong
            />
            <Choice
              icon="arrow-right"
              title="Bỏ qua"
              text="Vào Tổng quan với sổ trống, thêm khoản chi bằng nút + bất cứ lúc nào."
              disabled={busy !== null}
              onClick={finish}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Progress({ step }: { step: Step }) {
  return (
    <div className="flex items-center gap-2 pr-3" aria-label={`Bước ${step}/3`}>
      <span className="num text-[13px] font-semibold text-body" aria-hidden>
        {step}/3
      </span>
      <div className="flex gap-1" aria-hidden>
        {[1, 2, 3].map((s) => (
          <span key={s} className={`h-1.5 w-5 rounded-full ${s <= step ? 'bg-primary' : 'bg-line'}`} />
        ))}
      </div>
    </div>
  );
}

function Choice({
  icon,
  title,
  text,
  onClick,
  disabled,
  busy = false,
  strong = false,
}: {
  icon: string;
  title: string;
  text: string;
  onClick: () => void;
  disabled: boolean;
  busy?: boolean;
  strong?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex w-full items-start gap-3 rounded-panel border bg-white p-4 text-left shadow-panel transition-[border-color,transform] duration-200 enabled:hover:-translate-y-px disabled:opacity-60 ${
        strong ? 'border-primary/40' : 'border-line enabled:hover:border-primary/40'
      }`}
    >
      <span className={`tile-soft grid h-11 w-11 shrink-0 place-items-center rounded-[14px] ${strong ? 'bg-primary text-white' : 'bg-blush text-primary'}`}>
        <Icon name={icon} size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-bold text-heading">{busy ? 'Đang thêm…' : title}</span>
        <span className="mt-0.5 block text-[13.5px] leading-snug text-body">{text}</span>
      </span>
    </button>
  );
}
