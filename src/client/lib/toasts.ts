/**
 * Minimal global toast store for errors that have no natural place on the
 * page, e.g. an optimistic board change that the server rejected after its
 * dialog had already closed.
 */

import { useSyncExternalStore } from "react";

export interface Toast {
  id: number;
  message: string;
}

const AUTO_DISMISS_MS = 6000;
let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function showToast(message: string): void {
  // Collapse repeats (e.g. several drags failing for the same reason).
  if (toasts.some((t) => t.message === message)) return;
  const id = nextId++;
  toasts = [...toasts, { id, message }].slice(-3);
  emit();
  window.setTimeout(() => dismissToast(id), AUTO_DISMISS_MS);
}

export function useToasts(): readonly Toast[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => toasts,
  );
}
