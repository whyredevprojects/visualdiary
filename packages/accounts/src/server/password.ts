/**
 * Password hashing with PBKDF2-HMAC-SHA256 via WebCrypto, plugged into
 * better-auth in place of its default scrypt.
 *
 * Workers cap PBKDF2 at 100,000 iterations, so that is what we use. The
 * stored format is self-describing (`pbkdf2-sha256$<iterations>$<salt>$<hash>`)
 * so the parameters can be raised later and old hashes still verify.
 */

import { base64Url, fromBase64Url } from "./encoding";

const ALGORITHM = "pbkdf2-sha256";
const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, ITERATIONS);
  return [ALGORITHM, ITERATIONS, base64Url(salt), base64Url(hash)].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, iterations, salt, hash] = stored.split("$");
  if (algorithm !== ALGORITHM || !iterations || !salt || !hash) return false;
  const expected = fromBase64Url(hash);
  const actual = await derive(password, fromBase64Url(salt), Number(iterations));
  return actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  // Workers expose a constant-time comparison on SubtleCrypto.
  return crypto.subtle.timingSafeEqual(a, b);
}
