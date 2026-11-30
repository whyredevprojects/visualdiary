/**
 * Encryption at rest for users' Anthropic keys (docs/tidemark/ai-coaching.md §7.4).
 *
 * AES-256-GCM via WebCrypto with the Worker secret COACH_KEY_ENCRYPTION_KEY
 * (base64, 32 bytes), a fresh 12-byte IV per record, and additional
 * authenticated data binding the user id and key version, so a ciphertext
 * copied to another account (or relabelled with another version) fails to
 * decrypt. Plaintext keys live only in memory for one request; they are
 * never returned, logged or included in errors.
 */

import { base64Url, fromBase64Url } from "@workspace/accounts/server";

export const KEY_VERSION = 1;

export interface SealedKey {
  ciphertext: string;
  iv: string;
  keyVersion: number;
  /** Last four characters, for display. */
  hint: string;
}

export class KeyVaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeyVaultError";
  }
}

const encoder = new TextEncoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function importMasterKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new KeyVaultError("COACH_KEY_ENCRYPTION_KEY is not set");
  let key = keyCache.get(secret);
  if (!key) {
    let raw: Uint8Array;
    try {
      raw = Uint8Array.from(atob(secret.trim()), (c) => c.charCodeAt(0));
    } catch {
      throw new KeyVaultError("COACH_KEY_ENCRYPTION_KEY is not valid base64");
    }
    if (raw.length !== 32) throw new KeyVaultError("COACH_KEY_ENCRYPTION_KEY must be 32 bytes");
    key = crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    keyCache.set(secret, key);
  }
  return key;
}

const aad = (userId: string, version: number) =>
  encoder.encode(`tidemark/coach-key/v${version}/${userId}`);

export async function sealKey(
  secret: string | undefined,
  userId: string,
  apiKey: string,
): Promise<SealedKey> {
  const key = await importMasterKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad(userId, KEY_VERSION) },
    key,
    encoder.encode(apiKey),
  );
  return {
    ciphertext: base64Url(new Uint8Array(ciphertext)),
    iv: base64Url(iv),
    keyVersion: KEY_VERSION,
    hint: apiKey.slice(-4),
  };
}

/** Throws KeyVaultError on a wrong user, version, secret or any tampering. */
export async function openKey(
  secret: string | undefined,
  userId: string,
  sealed: Pick<SealedKey, "ciphertext" | "iv" | "keyVersion">,
): Promise<string> {
  if (sealed.keyVersion !== KEY_VERSION) throw new KeyVaultError("Unknown key version");
  const key = await importMasterKey(secret);
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: fromBase64Url(sealed.iv),
        additionalData: aad(userId, sealed.keyVersion),
      },
      key,
      fromBase64Url(sealed.ciphertext),
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new KeyVaultError("The stored key could not be decrypted");
  }
}
