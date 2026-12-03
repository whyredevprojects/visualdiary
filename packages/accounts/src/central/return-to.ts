/**
 * Central login: where a sign-in link leads once it's used. The login page
 * sends the destination with the email request; it is validated against the
 * app registry and kept server-side in a verification row keyed by the
 * link token's hash, so the emailed link carries nothing but its token and
 * still lands in the right app when opened in another browser.
 */

import { type AppMatchOptions, validateReturnTo } from "../apps";

/** What the return row holds. */
export interface StoredReturn {
  app: string;
  returnTo: string;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** `sign-in-return:<sha256(token)>`: never the token itself. */
export async function returnRowIdentifier(token: string): Promise<string> {
  return `sign-in-return:${await sha256Hex(token)}`;
}

/** The slice of better-auth's internal adapter these helpers use. */
interface VerificationStore {
  createVerificationValue(data: {
    identifier: string;
    value: string;
    expiresAt: Date;
  }): Promise<unknown>;
  findVerificationValue(
    identifier: string,
  ): Promise<{ value: string; expiresAt: Date } | null | undefined>;
  deleteVerificationByIdentifier(identifier: string): Promise<unknown>;
}

export async function storeReturnTo(
  adapter: VerificationStore,
  token: string,
  stored: StoredReturn,
  expiresAt: Date,
): Promise<void> {
  await adapter.createVerificationValue({
    identifier: await returnRowIdentifier(token),
    value: JSON.stringify(stored),
    expiresAt,
  });
}

/**
 * Takes (and deletes) the return row for a link token, re-validated against
 * the registry: the destination to redirect to, or the home app's URL when
 * there is no row (expired, or a link issued before central login).
 */
export async function consumeReturnTo(
  adapter: VerificationStore,
  token: string,
  options: AppMatchOptions,
): Promise<string> {
  const identifier = await returnRowIdentifier(token);
  const row = await adapter.findVerificationValue(identifier);
  if (row) await adapter.deleteVerificationByIdentifier(identifier);
  let returnTo: string | null = null;
  if (row && row.expiresAt >= new Date()) {
    try {
      const parsed = JSON.parse(row.value) as Partial<StoredReturn>;
      if (typeof parsed.returnTo === "string") returnTo = parsed.returnTo;
    } catch {
      // A malformed row just means "no destination".
    }
  }
  return validateReturnTo(returnTo, options).url;
}
