/**
 * Passkeys: better-auth's passkey plugin (`@better-auth/passkey`) as the
 * accounts Worker runs it. docs/accounts/passkeys-research.md is the design;
 * src/central/passkeys.ts has the HTTP routes the login pages use.
 *
 * - RP ID `deskdrawer.work` (PASSKEY_RP_ID), decided once: a passkey is bound
 *   to it for good, and it covers every `*.deskdrawer.work` host. Locally
 *   (plain http on localhost) the RP ID is always `localhost`.
 * - The only expected origin is the login origin (BETTER_AUTH_URL). Sibling
 *   subdomains may *ask* for an assertion under the shared RP ID, but the
 *   server refuses any whose origin isn't this one.
 * - User verification required, resident keys required (sign-in never takes
 *   an address, so only discoverable credentials can be used), attestation
 *   `none` (the plugin's only mode). The signature counter is stored but
 *   nothing relies on it: synced passkeys always report 0.
 */

import { getAuthenticatorName, passkey } from "@better-auth/passkey";
import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { DOMAIN_RESTRICTED_CODE, DOMAIN_RESTRICTED_MESSAGE, isEmailAllowed } from "./auth";
import { passkeys, users } from "./schema";

/** The bindings the passkey configuration reads. */
export interface PasskeyBindings {
  /** The login origin, e.g. https://accounts.deskdrawer.work. */
  BETTER_AUTH_URL?: string;
  /**
   * The WebAuthn RP ID every passkey is bound to (`deskdrawer.work`). Must
   * be BETTER_AUTH_URL's host or a parent of it. Ignored on a plain-http
   * localhost origin, where it is always `localhost`.
   */
  PASSKEY_RP_ID?: string;
  /**
   * Throttles the passkey options requests per IP. The login page asks for
   * sign-in options on every visit (passkey autofill), so they get their own
   * budget instead of spending AUTH_RATE_LIMITER's, which guards email
   * sends. Falls back to AUTH_RATE_LIMITER when absent.
   */
  PASSKEY_RATE_LIMITER?: RateLimit;
}

/**
 * Passkeys need a configured login origin to compare ceremonies against.
 * The accounts Worker always has one (BETTER_AUTH_URL in wrangler.jsonc).
 */
export function passkeysEnabled(env: PasskeyBindings): boolean {
  return !!env.BETTER_AUTH_URL;
}

export class PasskeyConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasskeyConfigError";
  }
}

export interface PasskeyConfig {
  rpID: string;
  /** The one origin ceremonies may run on. */
  origin: string;
}

/**
 * The RP ID and expected origin, validated. Throws PasskeyConfigError when
 * they can't work together, so a misconfigured deploy fails loudly instead
 * of binding passkeys to the wrong RP ID (which would orphan them later).
 */
export function passkeyConfig(env: PasskeyBindings): PasskeyConfig {
  if (!env.BETTER_AUTH_URL) {
    throw new PasskeyConfigError("Passkeys need BETTER_AUTH_URL (the login origin)");
  }
  let url: URL;
  try {
    url = new URL(env.BETTER_AUTH_URL);
  } catch {
    throw new PasskeyConfigError("BETTER_AUTH_URL is not a URL");
  }
  const host = url.hostname.toLowerCase();
  // WebAuthn's one exception to "secure contexts only": local development.
  if (url.protocol === "http:") {
    if (host !== "localhost") {
      throw new PasskeyConfigError("Passkeys need an https origin (or http://localhost)");
    }
    return { rpID: "localhost", origin: url.origin };
  }
  const rpID = env.PASSKEY_RP_ID?.trim().toLowerCase() ?? "";
  if (!rpID) throw new PasskeyConfigError("PASSKEY_RP_ID must be set (deskdrawer.work)");
  if (host !== rpID && !host.endsWith(`.${rpID}`)) {
    throw new PasskeyConfigError(`PASSKEY_RP_ID ${rpID} doesn't cover ${host}`);
  }
  return { rpID, origin: url.origin };
}

/** How long a session counts as fresh enough to add a passkey (better-auth's default). */
export const SESSION_FRESH_AGE = 60 * 60 * 24;

/** Longest passkey name we store. */
export const PASSKEY_NAME_MAX = 80;

const BROWSERS: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS|Chromium)\//, "Chrome"],
  [/\bVersion\/[\d.]+.*\bSafari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bWindows\b/, "Windows"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];

/**
 * A default name for a new passkey from the browser's User-Agent, from a
 * fixed vocabulary only ("Chrome on macOS", "iPhone"), so nothing a client
 * sends ends up verbatim in the "passkey added" email.
 */
export function deviceName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1];
  if (system === "iPhone" || system === "iPad") return system;
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  return system ?? browser ?? "Passkey";
}

/** A passkey's label: its name, else the authenticator's, else "Passkey". */
export function passkeyLabel(row: { name?: string | null; aaguid?: string | null }): string {
  return row.name?.trim() || getAuthenticatorName(row.aaguid) || "Passkey";
}

/** A name someone typed: trimmed, control characters dropped, 1–80 characters. */
export function normalizePasskeyName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point.
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return cleaned.length > 0 && cleaned.length <= PASSKEY_NAME_MAX ? cleaned : null;
}

export const PASSKEY_FAILED_CODE = "AUTHENTICATION_FAILED";

/**
 * The plugin, configured for the login origin. `domains` is
 * ALLOWED_EMAIL_DOMAINS: a passkey made while an address was allowed can't
 * sign in once it isn't (accounts are shared, so the check is repeated at
 * every sign-in, as for email).
 */
export function passkeyPlugin(
  /** null: passkeys off (a product's own sign-in); every ceremony then fails. */
  config: PasskeyConfig | null,
  options: { rpName: string; db: D1Database; domains: readonly string[] },
) {
  return passkey({
    rpID: config?.rpID ?? "invalid",
    rpName: options.rpName,
    // Exactly the login origin: never the request's Origin, never a wildcard.
    // An empty list makes the plugin refuse every ceremony.
    origin: config ? [config.origin] : [],
    authenticatorSelection: {
      residentKey: "required",
      requireResidentKey: true,
      userVerification: "required",
    },
    registration: {
      requireSession: true,
      // Only runs when the client sent no name, which the login pages never do.
      afterVerification: ({ ctx, verification }) => ({
        name:
          getAuthenticatorName(verification.registrationInfo?.aaguid) ??
          deviceName(ctx.headers?.get("user-agent")),
      }),
    },
    authentication: {
      afterVerification: async ({ verification, clientData }) => {
        // The plugin already requires the UV flag (userVerification
        // "required"); this keeps it so if that ever changes.
        if (!verification.authenticationInfo.userVerified) {
          throw new APIError("BAD_REQUEST", {
            code: PASSKEY_FAILED_CODE,
            message: "The passkey didn't verify you (no fingerprint, face or PIN).",
          });
        }
        const db = drizzle(options.db);
        const [owner] = await db
          .select({ email: users.email, emailVerified: users.emailVerified })
          .from(passkeys)
          .innerJoin(users, eq(users.id, passkeys.userId))
          .where(eq(passkeys.credentialID, clientData.id))
          .limit(1);
        if (!owner?.emailVerified) {
          throw new APIError("BAD_REQUEST", {
            code: PASSKEY_FAILED_CODE,
            message: "Couldn't sign you in with that passkey.",
          });
        }
        // Thrown before the session exists, so nothing needs undoing.
        if (!isEmailAllowed(owner.email, options.domains)) {
          throw new APIError("BAD_REQUEST", {
            code: DOMAIN_RESTRICTED_CODE,
            message: DOMAIN_RESTRICTED_MESSAGE,
          });
        }
        await db
          .update(passkeys)
          .set({ lastUsedAt: new Date() })
          .where(eq(passkeys.credentialID, clientData.id));
      },
    },
  });
}
