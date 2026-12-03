/**
 * The apps of the Desk Drawer suite: the one registry behind the login
 * origin's `return_to` allowlist and its per-app branding (login page
 * heading, email sender name and subject, accent colour).
 *
 * Plain data and pure functions, importable by Workers and browsers alike.
 * Adding an app is one entry here (plus its service binding and
 * `requireUser`; see the package README).
 */

/** The suite's display name ("Your Desk Drawer account works in all of its apps"). */
export const SUITE_NAME = "Desk Drawer";

export interface App {
  /** Stable id: stored with sign-in attempts and sent in `/api/config`. */
  readonly id: string;
  /** Display name: "Sign in to {name}", the email sender name. */
  readonly name: string;
  /** Production origin, exactly as `new URL(...).origin` prints it. */
  readonly origin: string;
  /**
   * Ports of the app's local dev servers. `http://localhost:<port>` is a
   * valid destination only when the login origin itself runs on plain http.
   */
  readonly devPorts: readonly number[];
  /** Identity colour for marks, fills and dots (docs/home/design.md 4.2). */
  readonly accent: string;
  /**
   * A darker variant of `accent` with at least 4.5:1 contrast against light
   * surfaces and against white text: for text, and for buttons with white
   * labels (the sign-in email's button).
   */
  readonly accentText: string;
}

export const APPS = [
  {
    id: "home",
    name: SUITE_NAME,
    origin: "https://deskdrawer.work",
    // dev server, Playwright's server (.dev.vars.e2e).
    devPorts: [5172, 5197],
    accent: "#b5832a",
    accentText: "#7d5510",
  },
  {
    id: "poker",
    name: "Planning Poker",
    origin: "https://poker.deskdrawer.work",
    // ng serve (proxies /api to wrangler dev), and `pnpm preview` on wrangler alone.
    devPorts: [4200, 8787],
    accent: "#4f46e5",
    accentText: "#4f46e5",
  },
  {
    id: "tidemark",
    name: "Tidemark",
    origin: "https://tidemark.deskdrawer.work",
    // dev server, Playwright's server (.dev.vars.e2e).
    devPorts: [5174, 5199],
    accent: "#487a5a",
    accentText: "#356246",
  },
  {
    id: "sandglass",
    name: "Sandglass",
    origin: "https://sandglass.deskdrawer.work",
    devPorts: [5175, 5198],
    accent: "#f86505",
    accentText: "#a83c00",
  },
  {
    id: "sprintdiary",
    name: "Sprint Diary",
    origin: "https://sprintdiary.deskdrawer.work",
    devPorts: [5173],
    accent: "#1f9e8c",
    accentText: "#0a6f61",
  },
] as const satisfies readonly App[];

export type AppId = (typeof APPS)[number]["id"];

/** Where sign-in goes when there is no valid destination. */
export const HOME_APP: App = APPS[0];

/** The longest `return_to` accepted. */
export const RETURN_TO_MAX_LENGTH = 2048;

export interface AppMatchOptions {
  /**
   * True when the login origin runs on plain http (local development): the
   * apps' `http://localhost:<devPort>` origins are then accepted too.
   */
  dev: boolean;
  /**
   * The login origin itself (accounts.deskdrawer.work), when the caller is
   * the accounts Worker: its own pages (say /account) are then valid
   * destinations too, branded as the home app. Never its API or login page.
   */
  loginOrigin?: string;
}

/** Paths on the login origin that are never a destination (loops, API). */
const LOGIN_ORIGIN_EXCLUDED = /^\/(api|login|auth)(\/|$)/;

export function appById(id: string): App | null {
  return APPS.find((app) => app.id === id) ?? null;
}

function devOrigins(app: App): string[] {
  return app.devPorts.map((port) => `http://localhost:${port}`);
}

/** The app whose origin is exactly this one, or null. */
export function appForOrigin(origin: string, options: AppMatchOptions): App | null {
  return (
    APPS.find(
      (app) => app.origin === origin || (options.dev && devOrigins(app).includes(origin)),
    ) ?? null
  );
}

/**
 * The app an absolute URL belongs to, or null if it isn't a URL we would
 * send someone to: it must parse as an absolute URL, be at most
 * RETURN_TO_MAX_LENGTH characters, carry no credentials, and its origin must
 * be exactly a registered one (https; http://localhost dev origins only with
 * `dev`). No wildcards: an unknown subdomain is never a match.
 */
export function appForUrl(url: string, options: AppMatchOptions): App | null {
  return parseReturnTo(url, options)?.app ?? null;
}

function parseReturnTo(value: string, options: AppMatchOptions): { app: App; url: string } | null {
  if (value.length > RETURN_TO_MAX_LENGTH) return null;
  let url: URL;
  try {
    // No base: relative and protocol-relative ("//evil.com") inputs throw.
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (options.loginOrigin && url.origin === options.loginOrigin) {
    return LOGIN_ORIGIN_EXCLUDED.test(url.pathname) ? null : { app: HOME_APP, url: url.href };
  }
  const app = appForOrigin(url.origin, options);
  return app ? { app, url: url.href } : null;
}

/** The home app's URL: production, or its first dev port with `dev`. */
export function homeUrl(options: AppMatchOptions): string {
  const port = HOME_APP.devPorts[0];
  return options.dev && port !== undefined ? `http://localhost:${port}/` : `${HOME_APP.origin}/`;
}

export interface ReturnTo {
  app: App;
  /** Normalised absolute URL (what the browser would resolve the input to). */
  url: string;
  /** False when the input was missing or refused and this is the home fallback. */
  valid: boolean;
}

/**
 * Where to send someone after sign-in. Anything `appForUrl` refuses (or
 * nothing) becomes the home app's URL, so callers can always redirect to
 * `url` without further checks.
 */
export function validateReturnTo(
  value: string | null | undefined,
  options: AppMatchOptions,
): ReturnTo {
  const parsed = value ? parseReturnTo(value, options) : null;
  if (parsed) return { ...parsed, valid: true };
  return { app: HOME_APP, url: homeUrl(options), valid: false };
}
