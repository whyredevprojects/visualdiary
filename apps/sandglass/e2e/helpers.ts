/**
 * Shared fixtures and helpers for the end-to-end suite.
 *
 * - `test` gives every test its own client IP (CF-Connecting-IP).
 * - Sign-in belongs to the central accounts service. The e2e dev server
 *   runs the fake one beside the app (vite.config.ts), so "Sign in" leads to
 *   the app's own /api/auth/dev-login form, which signs in by email alone.
 *   Users are created through that form with `page.request`, which shares
 *   the browser context's cookies: after `createUser(page)` the page is
 *   signed in. The real login pages have their own suite (apps/accounts/e2e).
 */

import {
  type APIRequestContext,
  type APIResponse,
  test as base,
  expect,
  type Page,
} from "@playwright/test";
import type { MeDto, SettingsDto, WorkDayDto } from "../src/shared/api";
import type { UpdateSettingsInput } from "../src/shared/schemas/settings";

export { expect };

/** Matches playwright.config.ts (timezoneId). */
export const TIME_ZONE = "Europe/Amsterdam";

/** The hour of the day now in TIME_ZONE, 0-23. */
export function hourNow(): number {
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
  return Number(hour);
}

/**
 * The same day every weekday, starting `hoursAgo` whole hours before the
 * current hour, so a spec reads the same whatever the time it runs.
 * Done for today asks "Leaving early?" only until five minutes before the scheduled end.
 */
export function everyDayFrom(hoursAgo: number, targetMinutes: number): UpdateSettingsInput {
  const start = `${String((hourNow() - hoursAgo + 24) % 24).padStart(2, "0")}:00`;
  return {
    schedule: Array.from({ length: 7 }, () => ({ targetMinutes, start })),
  } as unknown as UpdateSettingsInput;
}

/** A random private client IP; collisions within a minute are vanishingly rare. */
function randomIp(): string {
  const byte = () => Math.floor(Math.random() * 254) + 1;
  return `10.${byte()}.${byte()}.${byte()}`;
}

export interface TestUser {
  name: string;
  email: string;
}

export const test = base.extend<{ clientIp: string }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright fixtures take an object pattern
  clientIp: async ({}, use) => {
    await use(randomIp());
  },
  extraHTTPHeaders: async ({ clientIp }, use) => {
    await use({ "CF-Connecting-IP": clientIp });
  },
});

let userCounter = 0;

/** A fresh, never-used identity. */
export function newUser(label = "user"): TestUser {
  userCounter += 1;
  const id = `${Date.now().toString(36)}${userCounter}${Math.random().toString(36).slice(2, 6)}`;
  return { name: `E2E ${label}`, email: `e2e-${label}-${id}@example.com` };
}

/** The header a same-origin browser request would carry. */
function originHeaders(): Record<string, string> {
  return { Origin: baseURL() };
}

export function baseURL(): string {
  const url = test.info().project.use.baseURL;
  if (!url) throw new Error("baseURL is not configured");
  return url;
}

async function ok<T>(res: APIResponse, what: string): Promise<T> {
  if (!res.ok()) throw new Error(`${what} failed: ${res.status()} ${await res.text()}`);
  if (res.status() === 204) return undefined as T;
  return (await res.json()) as T;
}

/** JSON API call (`/api` + path) in the given cookie jar. */
export async function api<T>(
  request: APIRequestContext,
  method: "GET" | "PUT" | "PATCH" | "POST" | "DELETE",
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await request.fetch(`/api${path}`, {
    method,
    headers: originHeaders(),
    ...(data !== undefined ? { data } : {}),
  });
  return ok<T>(res, `${method} ${path}`);
}

/**
 * Signs `request`'s cookie jar in through the dev sign-in form (the fake
 * accounts service), creating the account (named `user.name`) the first
 * time.
 */
export async function signIn(
  request: APIRequestContext,
  user: Pick<TestUser, "email"> & { name?: string },
): Promise<void> {
  const res = await request.post("/api/auth/dev-login", {
    headers: originHeaders(),
    form: { email: user.email, name: user.name ?? "", next: "/" },
    maxRedirects: 0,
  });
  if (res.status() !== 303) {
    throw new Error(`dev sign-in failed: ${res.status()} ${await res.text()}`);
  }
}

export interface SetupOptions {
  settings?: UpdateSettingsInput;
  onboarded?: boolean;
}

/**
 * Creates a user in `request`'s cookie jar with explicit settings (the test
 * time zone) and onboarding done, and returns the user.
 */
export async function setupUser(
  request: APIRequestContext,
  options: SetupOptions & { user?: TestUser } = {},
): Promise<TestUser> {
  const user = options.user ?? newUser();
  await signIn(request, user);
  await api<SettingsDto>(request, "PATCH", "/settings", {
    timeZone: TIME_ZONE,
    ...options.settings,
  });
  if (options.onboarded !== false) await api(request, "POST", "/settings/onboarded");
  return user;
}

/** Signs the page's context in as a new, onboarded user. */
export function createUser(page: Page, options: SetupOptions = {}): Promise<TestUser> {
  return setupUser(page.request, options);
}

export const getMe = (request: APIRequestContext) => api<MeDto>(request, "GET", "/me");
export const getDay = (request: APIRequestContext, date: string) =>
  api<WorkDayDto>(request, "GET", `/days/${date}`);

/** On the dev sign-in form (where "Sign in" leads locally): signs in as `user`. */
export async function signInThroughUi(
  page: Page,
  user: Pick<TestUser, "email"> & { name?: string },
): Promise<void> {
  await expect(page.getByRole("heading", { name: "Dev sign-in" })).toBeVisible();
  await page.getByLabel("Email").fill(user.email);
  if (user.name) await page.getByLabel(/^Name/).fill(user.name);
  await page.getByRole("button", { name: "Sign in" }).click();
}
