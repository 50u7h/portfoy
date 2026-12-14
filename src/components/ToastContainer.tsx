import type { ToastItem } from '../types/portfolio';

interface ToastContainerProps {
  toasts: ToastItem[];
}

const PALETTE: Record<ToastItem['type'], string> = {
  success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200',
  error: 'bg-rose-950/95 border-rose-500/50 text-rose-200',
  info: 'bg-slate-900/95 border-blue-500/40 text-slate-100'
};

export function ToastContainer({ toasts }: ToastContainerProps) {
  return (
    <div className="fixed bottom-20 lg:bottom-6 right-4 z-50 flex flex-col gap-2 pointer-events-none max-w-[calc(100vw-2rem)] sm:max-w-xs w-full">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.type === 'error' ? 'alert' : 'status'}
          aria-live={t.type === 'error' ? 'assertive' : 'polite'}
          aria-atomic="true"
          className={`toast-enter pointer-events-auto border rounded-xl px-3.5 py-2.5 text-xs font-semibold shadow-xl backdrop-blur ${
            PALETTE[t.type] || PALETTE.info
          }`}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
}
