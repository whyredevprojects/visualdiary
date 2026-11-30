/**
 * Tidemark's service worker: shows nudges and opens the right screen when
 * one is tapped. It deliberately caches nothing: the app needs the network
 * for its data, and a stale cached shell would be worse than none.
 *
 * Compiled by Vite to /sw.js (see vite.config.ts). Must not import anything:
 * it is emitted as a standalone classic script.
 */

const sw = self as unknown as ServiceWorkerGlobalScope;

interface NudgePayload {
  title?: string;
  body?: string;
  tag?: string;
  /** Same-origin path to open, e.g. "/write/evening". */
  url?: string;
}

sw.addEventListener("install", () => {
  void sw.skipWaiting();
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(sw.clients.claim());
});

function parsePayload(data: PushMessageData | null): NudgePayload {
  if (!data) return {};
  try {
    return data.json() as NudgePayload;
  } catch {
    return { body: data.text() };
  }
}

/** Only same-origin paths may be opened from a notification. */
function safePath(url: unknown): string {
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//")) return "/today";
  try {
    const parsed = new URL(url, sw.location.origin);
    return parsed.origin === sw.location.origin
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : "/today";
  } catch {
    return "/today";
  }
}

sw.addEventListener("push", (event) => {
  const payload = parsePayload(event.data);
  const title = payload.title || "Tidemark";
  const options: NotificationOptions = {
    body: payload.body ?? "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data: { url: safePath(payload.url) },
  };
  if (payload.tag) options.tag = payload.tag;
  event.waitUntil(sw.registration.showNotification(title, options));
});

sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath((event.notification.data as { url?: unknown } | null)?.url);
  const target = new URL(path, sw.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Prefer a tab already on Tidemark: focus it and move it to the screen.
      for (const client of windows) {
        if (new URL(client.url).origin !== sw.location.origin) continue;
        const focused = await client.focus();
        try {
          await focused.navigate(target);
        } catch {
          // Uncontrolled clients can't be navigated; ask the page to do it.
          focused.postMessage({ type: "tidemark:navigate", url: path });
        }
        return;
      }
      await sw.clients.openWindow(target);
    })(),
  );
});
