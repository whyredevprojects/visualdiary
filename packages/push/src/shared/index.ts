/**
 * The JSON payload of a Web Push message. The app's service worker shows
 * `title`/`body` as a notification tagged `tag` (so a newer message replaces
 * an older one) and opens `url` on click. Apps may extend it (for example
 * with notification actions).
 */
export interface PushPayload {
  title: string;
  body: string;
  /** Same-origin app path to open, e.g. "/write/morning". */
  url: string;
  tag: string;
}

/**
 * Push services browsers actually hand out endpoints for. A Worker POSTs
 * to whatever endpoint a subscription names, so anything else is refused
 * (no requests to arbitrary hosts on a user's behalf).
 *
 * - Chrome, Opera, Brave, Samsung Internet (FCM): fcm.googleapis.com
 * - Firefox (Mozilla autopush): updates.push.services.mozilla.com; the older
 *   push.services.mozilla.com is kept for long-lived subscriptions
 * - Safari 16+ on macOS and iOS (APNs web push): web.push.apple.com; Apple
 *   documents *.push.apple.com as the hosts to allow
 * - Edge (WNS): regional hosts such as wns2-par02p.notify.windows.com
 */
export const PUSH_SERVICE_HOSTS: readonly string[] = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
];
export const PUSH_SERVICE_HOST_SUFFIXES: readonly string[] = [
  ".push.apple.com",
  ".notify.windows.com",
];

/** True for an https URL on a known push service, without a port or credentials. */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return (
    PUSH_SERVICE_HOSTS.includes(host) ||
    PUSH_SERVICE_HOST_SUFFIXES.some(
      (suffix) => host.endsWith(suffix) && host.length > suffix.length,
    )
  );
}
