/**
 * Sandglass's service worker.
 *
 * - App shell: the page and its hashed assets are cached so the app opens
 *   instantly and offline (concept §3: "caches the shell so it opens
 *   instantly"). Navigations are served from the cached shell and refreshed
 *   in the background (stale-while-revalidate); /assets/* are immutable and
 *   cache-first. The API is never cached: punches made offline wait in the
 *   Now screen's outbox (localStorage) and replay with their client ids.
 * - Reminders: shows Web Push notifications, with action buttons where the
 *   platform supports them ("Clock out now" opens /now?do=done, which
 *   performs the punch), and opens the right screen on click.
 *
 * Compiled by Vite to /sw.js (see vite.config.ts). Must not import anything:
 * it is emitted as a standalone classic script.
 */

const sw = self as unknown as ServiceWorkerGlobalScope;

const SHELL_CACHE = "sg-shell-v1";
const ASSET_CACHE = "sg-assets-v1";
const KNOWN_CACHES = [SHELL_CACHE, ASSET_CACHE];
/** The cached page every navigation falls back to (the SPA has one document). */
const SHELL_KEY = "/";
const SHELL_FILES = [
  "/manifest.webmanifest",
  "/theme-init.js",
  "/favicon.svg",
  "/icon-192.png",
  "/apple-touch-icon.png",
];
/** Hashed assets kept at most (old deploys' files age out). */
const MAX_ASSETS = 200;
/** Pages that must never come from a cache (old emailed sign-in links, forwarded on). */
const NO_CACHE_PATHS = ["/auth/confirm"];

interface ReminderAction {
  action: string;
  title: string;
  url?: string;
}

interface ReminderPayload {
  title?: string;
  body?: string;
  tag?: string;
  /** Same-origin path to open, e.g. "/now". */
  url?: string;
  actions?: ReminderAction[];
}

/** NotificationOptions with `actions` (not in every lib.dom version). */
interface ShowOptions extends NotificationOptions {
  actions?: { action: string; title: string }[];
}

interface NotificationData {
  url: string;
  /** action → path; an action without a path only dismisses. */
  actions: Record<string, string | null>;
}

/* ── Install, activate ────────────────────────────────────────────────── */

/** The hashed scripts and styles a page references. */
function assetUrls(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
    if (m[1]) out.add(m[1]);
  }
  return [...out];
}

async function precache(): Promise<void> {
  const shell = await caches.open(SHELL_CACHE);
  const assets = await caches.open(ASSET_CACHE);
  const res = await fetch(SHELL_KEY, { cache: "no-store", credentials: "same-origin" });
  if (!res.ok) return;
  const html = await res.clone().text();
  await shell.put(SHELL_KEY, res);
  await Promise.all([
    ...SHELL_FILES.map((path) => shell.add(path).catch(() => undefined)),
    ...assetUrls(html).map((path) => assets.add(path).catch(() => undefined)),
  ]);
}

sw.addEventListener("install", (event) => {
  // A failed precache must not block the new worker: it fills at runtime.
  event.waitUntil(precache().catch(() => undefined));
  void sw.skipWaiting();
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("sg-") && !KNOWN_CACHES.includes(key)) await caches.delete(key);
      }
      await sw.clients.claim();
    })(),
  );
});

/* ── Fetch ────────────────────────────────────────────────────────────── */

async function trimAssets(cache: Cache): Promise<void> {
  const keys = await cache.keys();
  const extra = keys.length - MAX_ASSETS;
  for (let i = 0; i < extra; i++) {
    const key = keys[i];
    if (key) await cache.delete(key);
  }
}

/** The cached shell at once (refreshed in the background), else the network. */
async function navigation(event: FetchEvent): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  const refresh = fetch(event.request)
    .then(async (res) => {
      const type = res.headers.get("Content-Type") ?? "";
      if (res.ok && type.includes("text/html")) {
        await cache.put(SHELL_KEY, res.clone());
        // Keep the new deploy's assets ready for the next open.
        const assets = await caches.open(ASSET_CACHE);
        const html = await res.clone().text();
        await Promise.all(
          assetUrls(html).map(async (path) => {
            if (!(await assets.match(path))) await assets.add(path).catch(() => undefined);
          }),
        );
        await trimAssets(assets);
      }
      return res;
    })
    .catch(() => null);
  const cached = await cache.match(SHELL_KEY);
  if (cached) {
    event.waitUntil(refresh);
    return cached;
  }
  return (await refresh) ?? Response.error();
}

async function assetFirst(request: Request): Promise<Response> {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

async function shellFile(event: FetchEvent): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(event.request);
  const refresh = fetch(event.request)
    .then(async (res) => {
      if (res.ok) await cache.put(event.request, res.clone());
      return res;
    })
    .catch(() => null);
  if (cached) {
    event.waitUntil(refresh);
    return cached;
  }
  return (await refresh) ?? Response.error();
}

sw.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (NO_CACHE_PATHS.includes(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(navigation(event));
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(assetFirst(request));
    return;
  }
  if (SHELL_FILES.includes(url.pathname)) event.respondWith(shellFile(event));
});

/* ── Push ─────────────────────────────────────────────────────────────── */

function parsePayload(data: PushMessageData | null): ReminderPayload {
  if (!data) return {};
  try {
    return data.json() as ReminderPayload;
  } catch {
    return { body: data.text() };
  }
}

/** Only same-origin paths may be opened from a notification. */
function safePath(url: unknown): string {
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//")) return "/now";
  try {
    const parsed = new URL(url, sw.location.origin);
    return parsed.origin === sw.location.origin
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : "/now";
  } catch {
    return "/now";
  }
}

sw.addEventListener("push", (event) => {
  const payload = parsePayload(event.data);
  const title = payload.title || "Sandglass";
  const actions = (payload.actions ?? []).slice(0, 2);
  const data: NotificationData = {
    url: safePath(payload.url),
    actions: Object.fromEntries(
      actions.map((a) => [a.action, typeof a.url === "string" ? safePath(a.url) : null]),
    ),
  };
  const options: ShowOptions = {
    body: payload.body ?? "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data,
  };
  if (actions.length > 0)
    options.actions = actions.map(({ action, title: t }) => ({ action, title: t }));
  if (payload.tag) options.tag = payload.tag;
  event.waitUntil(sw.registration.showNotification(title, options));
});

async function openPath(path: string): Promise<void> {
  const target = new URL(path, sw.location.origin).href;
  const windows = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
  // Prefer a tab already on Sandglass: focus it and move it to the screen.
  for (const client of windows) {
    if (new URL(client.url).origin !== sw.location.origin) continue;
    const focused = await client.focus();
    try {
      await focused.navigate(target);
    } catch {
      // Uncontrolled clients can't be navigated; ask the page to do it.
      focused.postMessage({ type: "sandglass:navigate", url: path });
    }
    return;
  }
  await sw.clients.openWindow(target);
}

sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data as Partial<NotificationData> | null;
  let path: string | null = safePath(data?.url);
  if (event.action) {
    const actionPath = data?.actions?.[event.action];
    // "Still working" and friends only dismiss.
    path = typeof actionPath === "string" ? safePath(actionPath) : null;
  }
  if (path !== null) event.waitUntil(openPath(path));
});
