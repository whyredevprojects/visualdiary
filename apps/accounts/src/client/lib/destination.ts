/**
 * Where a sign-in is headed, and what this browser remembers between the
 * sign-in page and the confirm page.
 *
 * Every tool name, colour and URL the pages show comes from the registry in
 * `@workspace/accounts/apps`, never from the request: `return_to` only
 * selects an entry, and anything the registry refuses reads as "no
 * destination" (the home app).
 */
import { type App, HOME_APP, type ReturnTo, validateReturnTo } from "@workspace/accounts/apps";
import { forgetPendingSignIn, rememberPendingSignIn } from "@workspace/accounts/client/core";

/** True when the login origin runs on plain http: dev origins are then valid. */
export function isDevOrigin(protocol: string = globalThis.location?.protocol ?? "https:"): boolean {
  return protocol === "http:";
}

export function resolveDestination(
  value: string | null | undefined,
  dev: boolean = isDevOrigin(),
): ReturnTo {
  return validateReturnTo(value, { dev });
}

/** True for a real tool, not the home fallback: shows the chip and "Back to …". */
export function hasToolContext(destination: ReturnTo): boolean {
  return destination.valid && destination.app.id !== HOME_APP.id;
}

/** The tool's mark on this origin (public/tools, copied from each app's favicon). */
export function markUrl(app: App): string {
  return `/tools/${app.id}.svg`;
}

/** Pages on this origin a sign-in may return to (`?next=`), besides the apps. */
const LOCAL_PAGES = new Set(["/account"]);

/** `next` from the query string, if it names one of this origin's own pages. */
export function localNext(value: string | null): string | null {
  return value && LOCAL_PAGES.has(value) ? value : null;
}

/** How the person just signed in, when the handoff may offer a passkey (design 3.4). */
export type SignedInWith = "email" | "google";

/**
 * The SPA's handoff page for a destination. `after`: the person just signed
 * in by email (or Google, whose callback builds the same path on the
 * Worker), so the handoff may offer a passkey.
 */
export function handoffPath(returnTo: string, { after }: { after?: SignedInWith } = {}): string {
  const path = `/continue?return_to=${encodeURIComponent(returnTo)}`;
  return after ? `${path}&after=${after}` : path;
}

/** `&after=` on the handoff, if it is one of ours. */
export function signedInWith(value: string | null): SignedInWith | null {
  return value === "email" || value === "google" ? value : null;
}

export function loginPath(
  options: {
    returnTo?: string | null;
    next?: string | null;
    notice?: string;
    signup?: boolean;
  } = {},
): string {
  const params = new URLSearchParams();
  if (options.returnTo) params.set("return_to", options.returnTo);
  if (options.next) params.set("next", options.next);
  if (options.signup) params.set("mode", "signup");
  if (options.notice) params.set("notice", options.notice);
  const query = params.toString();
  return query ? `/login?${query}` : "/login";
}

/* ── What the sign-in page leaves for the confirm page ─────────────────── */

/** Same key as `rememberPendingSignIn` in ./client/core; as long as the emailed link and code last. */
const PENDING_KEY = "accounts:pending-sign-in";
const PENDING_TTL_MS = 15 * 60 * 1000;

export interface Pending {
  email: string;
  /** The absolute destination (16.8: `next` holds `returnTo` on this origin). */
  returnTo: string;
}

export function rememberPending(pending: Pending): void {
  rememberPendingSignIn({ email: pending.email, next: pending.returnTo });
}

/**
 * Read straight from storage: `next` holds an absolute URL here, which
 * `safeNext` would drop.
 */
export function readPending(now: number = Date.now()): Pending | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "null") as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const { email, next, savedAt } = parsed as Record<string, unknown>;
    if (typeof email !== "string" || typeof savedAt !== "number") return null;
    if (!(now - savedAt < PENDING_TTL_MS && savedAt <= now)) {
      forgetPendingSignIn();
      return null;
    }
    return { email, returnTo: typeof next === "string" ? next : "" };
  } catch {
    return null;
  }
}

export { forgetPendingSignIn as forgetPending };

/* ── The last address used here, for prefilling ────────────────────────── */

const LAST_EMAIL_KEY = "dd:last-email";

export function rememberEmail(email: string): void {
  try {
    localStorage.setItem(LAST_EMAIL_KEY, email);
  } catch {
    // Storage blocked: nothing is prefilled next time.
  }
}

export function lastEmail(): string {
  try {
    return localStorage.getItem(LAST_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function forgetEmail(): void {
  try {
    localStorage.removeItem(LAST_EMAIL_KEY);
  } catch {
    // Nothing to do.
  }
}

/* ── Input helpers ─────────────────────────────────────────────────────── */

/** Digits only, at most six: what the code field keeps of what was typed or pasted. */
export function cleanCode(value: string): string {
  return value.replace(/\D/g, "").slice(0, 6);
}

/** A light check before asking the Worker (which validates properly). */
export function normaliseEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** "24 s" for the resend countdown. */
export function secondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}
