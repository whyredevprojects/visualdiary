/**
 * Web Push capability detection and device labels. Pure: callers inject the
 * environment, so this is unit-tested without a browser (push-support.test.ts).
 */

export type PushSupport =
  | "supported"
  /** iPhone/iPad Safari, not installed to the Home Screen. */
  | "ios-install"
  | "denied"
  | "unsupported";

export interface PushEnv {
  userAgent: string;
  /** navigator.maxTouchPoints (tells iPadOS apart from macOS). */
  maxTouchPoints: number;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  /** Notification.permission, or null when the API is missing. */
  permission: NotificationPermission | null;
  /** Running as an installed app (display-mode standalone or navigator.standalone). */
  standalone: boolean;
}

export function isIos(userAgent: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  // iPadOS 13+ reports itself as a Mac; touch support gives it away.
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

export function detectPushSupport(env: PushEnv): PushSupport {
  const ios = isIos(env.userAgent, env.maxTouchPoints);
  if (ios && !env.standalone) return "ios-install";
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return "unsupported";
  if (env.permission === "denied") return "denied";
  return "supported";
}

/** The spec's copy for each state where nudges can't be turned on (concept §4). */
export const PUSH_UNAVAILABLE_COPY: Record<Exclude<PushSupport, "supported">, string> = {
  "ios-install":
    "On iPhone and iPad, nudges need Tidemark on your Home Screen. Tap Share, then Add to Home Screen, open it from there, and turn nudges on.",
  denied:
    "Notifications are blocked for Tidemark in this browser. You can allow them in your browser's site settings. Until then, Tidemark will simply be here when you open it.",
  unsupported:
    "This browser can't show notifications. Try Tidemark in another browser, or on your phone.",
};

/** "Chrome on Mac", "Safari on iPhone", … for the device list. */
export function deviceLabel(userAgent: string, maxTouchPoints = 0): string {
  const ua = userAgent;
  let browser = "Browser";
  if (/Edg(A|iOS)?\//.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/.test(ua)) browser = "Opera";
  else if (/SamsungBrowser\//.test(ua)) browser = "Samsung Internet";
  else if (/Firefox\/|FxiOS\//.test(ua)) browser = "Firefox";
  else if (/Chrome\/|CriOS\/|Chromium\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua) && /Version\//.test(ua)) browser = "Safari";
  else if (/iPhone|iPad|iPod/.test(ua)) browser = "Safari";

  let os = "";
  if (/iPhone|iPod/.test(ua)) os = "iPhone";
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) os = "iPad";
  else if (/Android/.test(ua)) os = "Android";
  else if (/CrOS/.test(ua)) os = "ChromeOS";
  else if (/Macintosh|Mac OS X/.test(ua)) os = "Mac";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Linux/.test(ua)) os = "Linux";

  return os ? `${browser} on ${os}` : browser;
}

/** Decodes a base64url VAPID public key for pushManager.subscribe(). */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
