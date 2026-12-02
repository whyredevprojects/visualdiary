/**
 * VAPID (RFC 8292): the application server identifies itself to push
 * services with an ES256-signed JWT. Zero dependencies: WebCrypto only.
 *
 * The key is a P-256 private JWK (with x, y and d) kept as a secret
 * (VAPID_PRIVATE_JWK in each app), so the public key is read straight from it.
 */

import { base64Url, fromBase64Url } from "./encoding";

export interface VapidKeys {
  privateKey: CryptoKey;
  /** Uncompressed P-256 point (65 bytes). */
  publicKey: Uint8Array;
}

interface EcJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  d: string;
}

function parseJwk(json: string | undefined): EcJwk | null {
  if (!json) return null;
  try {
    const jwk = JSON.parse(json) as Partial<EcJwk>;
    if (
      jwk.kty === "EC" &&
      jwk.crv === "P-256" &&
      typeof jwk.x === "string" &&
      typeof jwk.y === "string" &&
      typeof jwk.d === "string"
    ) {
      return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d };
    }
  } catch {
    // invalid JSON: push is simply not configured
  }
  return null;
}

/** 0x04 ‖ x ‖ y */
export function uncompressedPoint(x: Uint8Array, y: Uint8Array): Uint8Array {
  const out = new Uint8Array(65);
  out[0] = 4;
  out.set(x, 1);
  out.set(y, 33);
  return out;
}

/** The applicationServerKey for PushManager.subscribe, or null if push isn't configured. */
export function vapidPublicKeyFromJwk(json: string | undefined): string | null {
  const jwk = parseJwk(json);
  if (!jwk) return null;
  return base64Url(uncompressedPoint(fromBase64Url(jwk.x), fromBase64Url(jwk.y)));
}

const cache = new Map<string, Promise<VapidKeys>>();

export function loadVapidKeys(json: string | undefined): Promise<VapidKeys> | null {
  const jwk = parseJwk(json);
  if (!jwk || !json) return null;
  let keys = cache.get(json);
  if (!keys) {
    keys = crypto.subtle
      .importKey("jwk", { ...jwk, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, [
        "sign",
      ])
      .then((privateKey) => ({
        privateKey,
        publicKey: uncompressedPoint(fromBase64Url(jwk.x), fromBase64Url(jwk.y)),
      }));
    cache.set(json, keys);
  }
  return keys;
}

const encoder = new TextEncoder();
const b64json = (value: unknown) => base64Url(encoder.encode(JSON.stringify(value)));

/** JWT lifetime; RFC 8292 caps it at 24 hours. */
export const VAPID_TTL_SECONDS = 12 * 60 * 60;

/** A signed ES256 JWT for the push service at `audience` (the endpoint's origin). */
export async function vapidJwt(
  keys: VapidKeys,
  audience: string,
  subject: string,
  now = Date.now(),
): Promise<string> {
  const header = b64json({ typ: "JWT", alg: "ES256" });
  const claims = b64json({
    aud: audience,
    exp: Math.floor(now / 1000) + VAPID_TTL_SECONDS,
    sub: subject,
  });
  const input = `${header}.${claims}`;
  // WebCrypto's ECDSA signature is already the raw r ‖ s form JWS uses.
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keys.privateKey,
    encoder.encode(input),
  );
  return `${input}.${base64Url(new Uint8Array(sig))}`;
}

/** The `Authorization` header value for a push request (RFC 8292 §3). */
export async function vapidAuthorization(
  keys: VapidKeys,
  endpoint: string,
  subject: string,
  now = Date.now(),
): Promise<string> {
  const jwt = await vapidJwt(keys, new URL(endpoint).origin, subject, now);
  return `vapid t=${jwt}, k=${base64Url(keys.publicKey)}`;
}

/** RFC 8292 wants a contact URI: the app's https origin, else a mailto. */
export function vapidSubject(baseUrl: string | undefined): string {
  if (baseUrl?.startsWith("https://")) return new URL(baseUrl).origin;
  return "mailto:noreply@yehudardevelopment.com";
}
