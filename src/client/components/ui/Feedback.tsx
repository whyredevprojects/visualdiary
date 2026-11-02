import type { ReactNode } from "react";
import { errorMessage } from "../../lib/api";
import { Spinner } from "./Button";

export function ErrorNotice({ error, className = "" }: { error: unknown; className?: string }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className={`rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger ${className}`}
    >
      {errorMessage(error)}
    </p>
  );
}

export function PageLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex min-h-[40vh] items-center justify-center gap-3 text-ink-3" role="status">
      <Spinner />
      <span className="text-sm">{label}</span>
    </div>
  );
}

export function PageError({ error, action }: { error: unknown; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-24 text-center">
      <h1 className="text-xl font-semibold">Couldn't load this page</h1>
      <p className="text-sm text-ink-2">{errorMessage(error)}</p>
      {action}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line-strong px-6 py-12 text-center">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </div>
  );
}
