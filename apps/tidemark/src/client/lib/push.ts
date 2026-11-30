/** Browser side of Web Push: permission, subscription and registration. */

import { LIMITS } from "../../shared/domain";
import {
  detectPushSupport,
  deviceLabel,
  type PushEnv,
  type PushSupport,
  urlBase64ToUint8Array,
} from "./push-support";
import { registerPushDevice, unregisterPushDevice } from "./queries";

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
  return deviceLabel(navigator.userAgent, navigator.maxTouchPoints ?? 0).slice(
    0,
    LIMITS.deviceLabelMax,
  );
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

/**
 * Asks for permission (only ever called from a tap), subscribes this browser
 * and registers it with the server.
 */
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
 * Signing out: this browser stops getting the account's nudges. Removes
 * the server row (needs the session, so call it before signing out) and the
 * browser subscription. Never registers a service worker; never throws.
 */
export async function forgetThisDeviceOnSignOut(): Promise<void> {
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
