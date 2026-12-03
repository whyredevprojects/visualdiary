import { SUITE_NAME } from "@workspace/accounts/apps";
import { createContext, type RefObject, useContext, useEffect, useRef, useState } from "react";
import { type AccountsClient, httpClient, type PublicConfig, type SessionUser } from "./api";

/** The HTTP client, swappable for a fake in tests. */
export const ClientContext = createContext<AccountsClient>(httpClient);

export function useClient(): AccountsClient {
  return useContext(ClientContext);
}

/** Leaving the SPA (to an app, to /api/continue, to Google). Stubbable in tests. */
export const browser = {
  replace(url: string): void {
    window.location.replace(url);
  },
  assign(url: string): void {
    window.location.assign(url);
  },
};

/** "Sign in · Desk Drawer" (design 7: route changes update the title). */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title === SUITE_NAME ? SUITE_NAME : `${title} · ${SUITE_NAME}`;
  }, [title]);
}

/**
 * Moves focus to the element (the card's h1, tabindex -1) whenever `key`
 * changes after the first render: state changes inside the auth card are
 * announced by moving focus to the new heading (design 7).
 */
export function useFocusOnChange<T extends HTMLElement>(key: unknown): RefObject<T | null> {
  const ref = useRef<T>(null);
  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the trigger.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    ref.current?.focus();
  }, [key]);
  return ref;
}

export type Loadable<T> =
  | { state: "loading" }
  | { state: "ready"; value: T }
  | { state: "error"; error: unknown };

/** GET /api/config for this destination. */
export function useConfig(returnTo: string | null): Loadable<PublicConfig> & { retry(): void } {
  const client = useClient();
  const [result, setResult] = useState<Loadable<PublicConfig>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the request.
  useEffect(() => {
    let cancelled = false;
    client.config(returnTo).then(
      (value) => !cancelled && setResult({ state: "ready", value }),
      (error: unknown) => !cancelled && setResult({ state: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [client, returnTo, attempt]);
  return { ...result, retry: () => setAttempt((n) => n + 1) };
}

/** The signed-in user (null when signed out). */
export function useSession(): Loadable<SessionUser | null> & {
  set(user: SessionUser | null): void;
} {
  const client = useClient();
  const [result, setResult] = useState<Loadable<SessionUser | null>>({ state: "loading" });
  useEffect(() => {
    let cancelled = false;
    client.session().then(
      (value) => !cancelled && setResult({ state: "ready", value }),
      (error: unknown) => !cancelled && setResult({ state: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [client]);
  return { ...result, set: (value) => setResult({ state: "ready", value }) };
}

/** Desktop only: phones would open the keyboard over the page on load. */
export function prefersAutofocus(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;
}

/** A clock that ticks every second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}
