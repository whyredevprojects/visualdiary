/**
 * Browser side of Web Push: permission, subscription and registration
 * (lifted from Tidemark onto @workspace/push/client).
 */

import {
  detectPushSupport,
  deviceLabel,
  type PushEnv,
  type PushSupport,
  urlBase64ToUint8Array,
} from "@workspace/push/client";
import { DEVICE_LABEL_MAX } from "../../../shared/schemas/settings";
import { registerPushDevice, unregisterPushDevice } from "./queries";

export type { PushSupport } from "@workspace/push/client";

/** The copy for each state where reminders can't be turned on (Tidemark's, in Sandglass's words). */
export const PUSH_UNAVAILABLE_COPY: Record<Exclude<PushSupport, "supported">, string> = {
  "ios-install":
    "On iPhone and iPad, reminders need Sandglass on your Home Screen. Tap Share, then Add to Home Screen, open it from there, and turn reminders on.",
  denied:
    "Notifications are blocked for Sandglass in this browser. You can allow them in your browser's site settings. Until then, Sandglass will simply be here when you open it.",
  unsupported:
    "This browser can't show notifications. Try Sandglass in another browser, or on your phone.",
};

export function readPushEnv(): PushEnv {
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    userAgent: nav.userAgent,
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    hasServiceWorker: "serviceWorker" in nav,
    hasPushManager: "PushManager" in window,
    hasNotification: "Notification" in window,
    permission: "Notification" in window ? Notification.permission : null,
    standalone:
      nav.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true,
  };
}

export function currentPushSupport(): PushSupport {
  return detectPushSupport(readPushEnv());
}

export function thisDeviceLabel(): string {
  return deviceLabel(navigator.userAgent, navigator.maxTouchPoints ?? 0).slice(0, DEVICE_LABEL_MAX);
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  try {
    const reg = await registration();
    return (await reg?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

export type SubscribeResult =
  | { ok: true }
  | { ok: false; reason: PushSupport | "not_configured" | "failed" };

/** Asks for permission (only ever from a tap), subscribes this browser and registers it. */
export async function subscribeThisDevice(vapidPublicKey: string | null): Promise<SubscribeResult> {
  const support = currentPushSupport();
  if (support !== "supported") return { ok: false, reason: support };
  if (!vapidPublicKey) return { ok: false, reason: "not_configured" };

  const permission = await Notification.requestPermission();
  if (permission === "denied") return { ok: false, reason: "denied" };
  if (permission !== "granted") return { ok: false, reason: "failed" };

  try {
    const reg = await registration();
    if (!reg) return { ok: false, reason: "unsupported" };
    let sub = await reg.pushManager.getSubscription();
    sub ??= await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
    const json = sub.toJSON();
    await registerPushDevice({
      endpoint: sub.endpoint,
      keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
      label: thisDeviceLabel(),
    });
    return { ok: true };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** Unsubscribes this browser and forgets it on the server. */
export async function unsubscribeThisDevice(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => false);
  await unregisterPushDevice(endpoint);
}

/**
 * Signing out (or deleting the data): this browser stops getting the
 * account's reminders. Removes the server row first (it needs the session),
 * then the browser subscription. Never registers a worker; never throws.
 */
export async function forgetThisDevice(): Promise<void> {
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await unregisterPushDevice(endpoint).catch(() => undefined);
    await sub.unsubscribe().catch(() => false);
  } catch {
    // Best effort: a device we couldn't reach is dropped after failed sends.
  }
}
