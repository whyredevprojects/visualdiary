/** A real browser-like push subscription (valid P-256 key) and a stubbed push service. */

import { vi } from "vitest";
import type { PushSubscribeInput } from "../../src/shared/schemas/settings";

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export async function fakeSubscription(label = "Test device"): Promise<PushSubscribeInput> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const raw = (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer;
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`,
    keys: { p256dh: b64url(raw), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
    label,
  };
}

/** Intercepts requests to push services; returns the recorded endpoints. */
export function stubPushService(status = 201) {
  const endpoints: string[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    endpoints.push(url);
    return new Response(null, { status });
  });
  return { endpoints, restore: () => spy.mockRestore() };
}
