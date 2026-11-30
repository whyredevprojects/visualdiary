import { dismissToast, useToasts } from "../lib/toasts";

export function Toaster() {
  const toasts = useToasts();
  return (
    <div
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="alert"
          className="pointer-events-auto flex max-w-md items-start gap-3 rounded-lg bg-primary px-4 py-3 text-sm text-primary-ink shadow-lg"
        >
          <span className="flex-1">{t.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="-my-0.5 rounded px-1 opacity-70 hover:opacity-100"
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
