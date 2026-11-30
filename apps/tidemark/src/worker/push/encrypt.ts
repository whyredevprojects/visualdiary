/**
 * Message Encryption for Web Push (RFC 8291) with the aes128gcm content
 * coding (RFC 8188), in WebCrypto. One record; the payload must fit in it.
 */

import { fromBase64Url } from "@workspace/accounts/server";

const RECORD_SIZE = 4096;
const encoder = new TextEncoder();

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

export interface EphemeralKey {
  privateKey: CryptoKey;
  /** Uncompressed point. */
  publicKey: Uint8Array;
}

export async function generateEphemeralKey(): Promise<EphemeralKey> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const raw = (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer;
  return { privateKey: pair.privateKey, publicKey: new Uint8Array(raw) };
}

export interface EncryptOptions {
  /** For tests (RFC 8291 Appendix A); random otherwise. */
  ephemeral?: EphemeralKey;
  salt?: Uint8Array;
}

/**
 * Encrypts `plaintext` for a subscription with keys `p256dh` and `auth`
 * (both base64url, as the browser reports them). Returns the request body.
 */
export async function encryptPayload(
  plaintext: Uint8Array,
  p256dh: string,
  auth: string,
  options: EncryptOptions = {},
): Promise<Uint8Array> {
  const uaPublic = fromBase64Url(p256dh);
  const authSecret = fromBase64Url(auth);
  const ephemeral = options.ephemeral ?? (await generateEphemeralKey());
  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  if (plaintext.length + 1 + 16 + 86 > RECORD_SIZE) throw new RangeError("Push payload too large");

  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      // workers-types spells the member `$public`; the runtime takes the standard `public`.
      { name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      ephemeral.privateKey,
      256,
    ),
  );

  // RFC 8291 §3.4
  const keyInfo = concat(encoder.encode("WebPush: info\0"), uaPublic, ephemeral.publicKey);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  // RFC 8188 §2.2, 2.3
  const cek = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);

  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // A single (and so last) record: the padding delimiter is 0x02.
  const padded = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, padded),
  );

  const header = new Uint8Array(16 + 4 + 1 + ephemeral.publicKey.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = ephemeral.publicKey.length;
  header.set(ephemeral.publicKey, 21);
  return concat(header, ciphertext);
}
