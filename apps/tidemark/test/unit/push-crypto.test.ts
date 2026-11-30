import { env } from "cloudflare:workers";
import { base64Url, fromBase64Url } from "@workspace/accounts/server";
import { describe, expect, it } from "vitest";
import { encryptPayload } from "../../src/worker/push/encrypt";
import {
  loadVapidKeys,
  vapidAuthorization,
  vapidJwt,
  vapidPublicKeyFromJwk,
  vapidSubject,
} from "../../src/worker/push/vapid";

// RFC 8291, Section 5 and Appendix A.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  result:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

async function rfcEphemeral() {
  const pub = fromBase64Url(RFC.asPublic);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: base64Url(pub.slice(1, 33)),
    y: base64Url(pub.slice(33, 65)),
    d: RFC.asPrivate,
  };
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  return { privateKey, publicKey: pub };
}

describe("Web Push payload encryption (RFC 8291)", () => {
  it("matches the RFC 8291 Appendix A test vector byte for byte", async () => {
    const body = await encryptPayload(
      new TextEncoder().encode(RFC.plaintext),
      RFC.uaPublic,
      RFC.auth,
      { ephemeral: await rfcEphemeral(), salt: fromBase64Url(RFC.salt) },
    );
    expect(body.length).toBe(144);
    expect(base64Url(body)).toBe(RFC.result);
  });

  it("writes the aes128gcm header: salt, record size 4096, key id", async () => {
    const body = await encryptPayload(new TextEncoder().encode("hi"), RFC.uaPublic, RFC.auth);
    const view = new DataView(body.buffer, body.byteOffset);
    expect(view.getUint32(16)).toBe(4096);
    expect(body[20]).toBe(65);
    expect(body[21]).toBe(4);
    // Random salt and key: two encryptions differ.
    const again = await encryptPayload(new TextEncoder().encode("hi"), RFC.uaPublic, RFC.auth);
    expect(base64Url(again)).not.toBe(base64Url(body));
  });

  it("rejects a payload that doesn't fit one record", async () => {
    await expect(encryptPayload(new Uint8Array(4000), RFC.uaPublic, RFC.auth)).rejects.toThrow(
      RangeError,
    );
  });
});

describe("VAPID (RFC 8292)", () => {
  it("derives the public key from the private JWK", () => {
    const jwk = JSON.parse(env.VAPID_PRIVATE_JWK) as { x: string; y: string };
    const key = vapidPublicKeyFromJwk(env.VAPID_PRIVATE_JWK);
    expect(key).not.toBeNull();
    const raw = fromBase64Url(key ?? "");
    expect(raw.length).toBe(65);
    expect(raw[0]).toBe(4);
    expect(base64Url(raw.slice(1, 33))).toBe(jwk.x);
    expect(base64Url(raw.slice(33))).toBe(jwk.y);
    expect(vapidPublicKeyFromJwk(undefined)).toBeNull();
    expect(vapidPublicKeyFromJwk("not json")).toBeNull();
    expect(vapidPublicKeyFromJwk('{"kty":"RSA"}')).toBeNull();
  });

  it("signs an ES256 JWT that verifies with the public key", async () => {
    const keys = await loadVapidKeys(env.VAPID_PRIVATE_JWK);
    if (!keys) throw new Error("no keys");
    const now = Date.parse("2026-11-30T12:00:00Z");
    const jwt = await vapidJwt(keys, "https://push.example.net", "https://tidemark.test", now);
    const [h = "", c = "", s = ""] = jwt.split(".");
    expect(JSON.parse(new TextDecoder().decode(fromBase64Url(h)))).toEqual({
      typ: "JWT",
      alg: "ES256",
    });
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(c)));
    expect(claims).toEqual({
      aud: "https://push.example.net",
      exp: now / 1000 + 12 * 3600,
      sub: "https://tidemark.test",
    });
    const publicKey = await crypto.subtle.importKey(
      "raw",
      keys.publicKey,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const sig = fromBase64Url(s);
    expect(sig.length).toBe(64);
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      sig,
      new TextEncoder().encode(`${h}.${c}`),
    );
    expect(ok).toBe(true);
    // A tampered claim no longer verifies.
    const forged = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      sig,
      new TextEncoder().encode(`${h}.${c}x`),
    );
    expect(forged).toBe(false);
  });

  it("builds the vapid Authorization header with the endpoint's origin as audience", async () => {
    const keys = await loadVapidKeys(env.VAPID_PRIVATE_JWK);
    if (!keys) throw new Error("no keys");
    const header = await vapidAuthorization(
      keys,
      "https://fcm.googleapis.com/fcm/send/abc:123",
      "mailto:a@b.c",
    );
    const m = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(header);
    expect(m).not.toBeNull();
    expect(m?.[2]).toBe(vapidPublicKeyFromJwk(env.VAPID_PRIVATE_JWK));
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(m?.[1]?.split(".")[1] ?? "")));
    expect(claims.aud).toBe("https://fcm.googleapis.com");
  });

  it("uses the https origin as subject, else a mailto", () => {
    expect(vapidSubject("https://tidemark.example.com/x")).toBe("https://tidemark.example.com");
    expect(vapidSubject("http://localhost:5174")).toMatch(/^mailto:/);
    expect(vapidSubject(undefined)).toMatch(/^mailto:/);
  });
});
