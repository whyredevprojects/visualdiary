/**
 * Passkeys in the browser: the WebAuthn ceremonies around the Worker's
 * /api/auth/passkey/* routes, feature detection, and the WebAuthn Signal API
 * (docs/accounts/passkeys-research.md, section 3).
 *
 * `@simplewebauthn/browser` is loaded on first use, so the sign-in page's
 * first paint doesn't wait for it (design 8: the passkey code is a lazy
 * chunk). Only one ceremony runs at a time: starting one aborts the one in
 * flight (its WebAuthnAbortService), which is how the button takes over
 * from a pending autofill request.
 */
import type { AccountsClient, PasskeyView } from "../api";
import { ApiError } from "../api";

type Browser = typeof import("@simplewebauthn/browser");
let library: Promise<Browser> | undefined;
const load = (): Promise<Browser> => {
  library ??= import("@simplewebauthn/browser");
  return library;
};

/** Why a ceremony didn't end in a sign-in (or a new passkey). */
export type PasskeyFailure =
  /** Superseded by another ceremony, or the page moved on: say nothing. */
  | "aborted"
  /** The person closed the browser's sheet, or had no passkey to offer. */
  | "cancelled"
  | "unsupported"
  /** Sign-in: the server doesn't know the passkey (deleted here, still in the manager). */
  | "not_found"
  /** Adding: this authenticator already holds a passkey for the account. */
  | "exists"
  /** Adding: the session is too old; confirm by email code first. */
  | "not_fresh"
  | "signed_out"
  | "domain_restricted"
  | "offline"
  | "rate_limited"
  | "failed";

export class PasskeyError extends Error {
  constructor(
    readonly kind: PasskeyFailure,
    /** For not_found: what to tell the Signal API. */
    readonly unknown?: { rpId: string; credentialId: string },
  ) {
    super(kind);
    this.name = "PasskeyError";
  }
}

/** Maps what a ceremony threw (browser or Worker) to a PasskeyFailure. */
export function classifyPasskeyError(error: unknown): PasskeyFailure {
  if (error instanceof PasskeyError) return error.kind;
  if (error instanceof ApiError) {
    if (error.status === 0) return "offline";
    if (error.status === 429) return "rate_limited";
    if (error.status === 401) return "signed_out";
    switch (error.code) {
      case "PASSKEY_NOT_FOUND":
        return "not_found";
      case "SESSION_NOT_FRESH":
        return "not_fresh";
      case "domain_restricted":
        return "domain_restricted";
      default:
        return "failed";
    }
  }
  const e = (error ?? {}) as { name?: unknown; code?: unknown; message?: unknown };
  // SimpleWebAuthn's WebAuthnError keeps the DOMException's name and adds a code.
  if (e.code === "ERROR_CEREMONY_ABORTED" || e.name === "AbortError") return "aborted";
  if (e.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" || e.name === "InvalidStateError") {
    return "exists";
  }
  // Cancelled, timed out, no matching passkey, or user verification failed:
  // browsers deliberately report all of these the same way.
  if (e.name === "NotAllowedError") return "cancelled";
  if (
    e.name === "NotSupportedError" ||
    (typeof e.message === "string" && /not supported/i.test(e.message))
  ) {
    return "unsupported";
  }
  return "failed";
}

/** WebAuthn exists at all (the button and the account section need it). */
export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

/** Passkey autofill (conditional mediation) is available. */
export async function autofillAvailable(): Promise<boolean> {
  if (!passkeysSupported()) return false;
  try {
    return (await PublicKeyCredential.isConditionalMediationAvailable?.()) === true;
  } catch {
    return false;
  }
}

/** This device can make a passkey itself (fingerprint, face, screen lock). */
export async function platformPasskeyAvailable(): Promise<boolean> {
  if (!passkeysSupported()) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** Stops the ceremony in flight, if any (leaving the page, sending an email). */
export function cancelPasskeyCeremony(): void {
  void library?.then((lib) => lib.WebAuthnAbortService.cancelCeremony());
}

/**
 * Each options request replaces the challenge cookie, so they run one after
 * another, in the order the ceremonies started: the last one started is the
 * one whose challenge the cookie holds.
 */
let optionsQueue: Promise<unknown> = Promise.resolve();
function inTurn<T>(fetchOptions: () => Promise<T>): Promise<T> {
  const turn = optionsQueue.then(fetchOptions, fetchOptions);
  optionsQueue = turn.catch(() => undefined);
  return turn;
}

/**
 * Signs in with a passkey. `autofill` waits for the person to pick one from
 * the email field's autofill list; otherwise the browser shows its sheet.
 * `current` lets a caller drop a ceremony it no longer wants before the
 * browser is asked. Resolves with the signed-in address; rejects with a
 * PasskeyError.
 */
export async function signInWithPasskey(
  client: AccountsClient,
  { autofill = false, current = () => true }: { autofill?: boolean; current?: () => boolean } = {},
): Promise<{ email: string }> {
  if (!passkeysSupported()) throw new PasskeyError("unsupported");
  let rpId = "";
  let credentialId = "";
  try {
    const lib = await load();
    const options = (await inTurn(() => client.passkeyAuthenticationOptions())) as Parameters<
      Browser["startAuthentication"]
    >[0]["optionsJSON"];
    if (!current()) throw new PasskeyError("aborted");
    rpId = options.rpId ?? location.hostname;
    const response = await lib.startAuthentication({
      optionsJSON: options,
      useBrowserAutofill: autofill,
    });
    credentialId = response.id;
    return await client.passkeySignIn(response);
  } catch (error) {
    const kind = classifyPasskeyError(error);
    throw new PasskeyError(kind, kind === "not_found" ? { rpId, credentialId } : undefined);
  }
}

/** Creates a passkey for the signed-in account. Rejects with a PasskeyError. */
export async function addPasskey(client: AccountsClient): Promise<PasskeyView> {
  if (!passkeysSupported()) throw new PasskeyError("unsupported");
  try {
    const lib = await load();
    const options = (await inTurn(() => client.passkeyRegistrationOptions())) as Parameters<
      Browser["startRegistration"]
    >[0]["optionsJSON"];
    const response = await lib.startRegistration({ optionsJSON: options });
    return await client.passkeyRegister(response);
  } catch (error) {
    throw new PasskeyError(classifyPasskeyError(error));
  }
}

/* ── The WebAuthn Signal API (Chrome/Edge 132+, Safari 26) ─────────────── */

type SignalApi = {
  signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>;
  signalAllAcceptedCredentials?: (options: {
    rpId: string;
    userId: string;
    allAcceptedCredentialIds: string[];
  }) => Promise<void>;
  signalCurrentUserDetails?: (options: {
    rpId: string;
    userId: string;
    name: string;
    displayName: string;
  }) => Promise<void>;
};

/** One Signal API method, bound, or undefined where the browser lacks it. */
function signal<K extends keyof SignalApi>(name: K): SignalApi[K] | undefined {
  if (!passkeysSupported()) return undefined;
  const api = PublicKeyCredential as unknown as SignalApi;
  const method = api[name];
  return typeof method === "function" ? (method.bind(api) as SignalApi[K]) : undefined;
}

/** Hints are best-effort: a browser that refuses one changes nothing. */
async function quietly(call: () => Promise<void>): Promise<void> {
  try {
    await call();
  } catch {
    // Nothing to do.
  }
}

/** Tells the password manager the server no longer knows this passkey. */
export async function signalUnknownPasskey(rpId: string, credentialId: string): Promise<void> {
  const unknown = signal("signalUnknownCredential");
  if (unknown) await quietly(() => unknown({ rpId, credentialId }));
}

/**
 * Tells the password manager which passkeys the account still has, and the
 * account's current address and name. The plugin makes up a new WebAuthn
 * user handle for every passkey, so each handle has exactly one.
 */
export async function signalAccountPasskeys(
  rpId: string,
  user: { email: string; name: string },
  passkeys: Pick<PasskeyView, "credentialId" | "userHandle">[],
): Promise<void> {
  const accepted = signal("signalAllAcceptedCredentials");
  const details = signal("signalCurrentUserDetails");
  for (const { userHandle: userId, credentialId } of passkeys) {
    if (!userId) continue;
    if (accepted) {
      await quietly(() => accepted({ rpId, userId, allAcceptedCredentialIds: [credentialId] }));
    }
    if (details) {
      const displayName = user.name || user.email;
      await quietly(() => details({ rpId, userId, name: user.email, displayName }));
    }
  }
}

/** After removing a passkey here: asks the password manager to drop it too. */
export async function signalRemovedPasskey(
  rpId: string,
  removed: { credentialId: string; userHandle: string | null },
): Promise<void> {
  const accepted = signal("signalAllAcceptedCredentials");
  const userId = removed.userHandle;
  if (accepted && userId) {
    await quietly(() => accepted({ rpId, userId, allAcceptedCredentialIds: [] }));
  }
  await signalUnknownPasskey(rpId, removed.credentialId);
}

/* ── The account page list (design 3.7) ───────────────────────────────── */

const DAY_MS = 24 * 60 * 60 * 1000;
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "3 Dec 2026". */
export function formatDay(ms: number): string {
  return dateFormat.format(ms);
}

/** "today", "yesterday", "3 days ago", else the date. */
export function formatLastUsed(ms: number | null, now: number = Date.now()): string {
  if (ms === null) return "Never used";
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  const days = Math.max(0, Math.ceil((startOfToday - ms) / DAY_MS));
  if (ms >= startOfToday) return "Last used today";
  if (days <= 1) return "Last used yesterday";
  if (days < 7) return `Last used ${days} days ago`;
  return `Last used ${formatDay(ms)}`;
}

/* ── The post-sign-in offer (design 3.4): don't nag ───────────────────── */

const OFFER_KEY = "dd:passkey-offer-dismissed";
/** "Not now" holds for this long per account on this browser. */
export const OFFER_SNOOZE_MS = 90 * 24 * 60 * 60 * 1000;

function dismissals(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(OFFER_KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function offerDismissed(userId: string, now: number = Date.now()): boolean {
  const at = dismissals()[userId];
  return typeof at === "number" && now - at < OFFER_SNOOZE_MS && at <= now;
}

export function dismissOffer(userId: string, now: number = Date.now()): void {
  try {
    localStorage.setItem(OFFER_KEY, JSON.stringify({ ...dismissals(), [userId]: now }));
  } catch {
    // Storage blocked: the offer may come back after the next email sign-in.
  }
}
