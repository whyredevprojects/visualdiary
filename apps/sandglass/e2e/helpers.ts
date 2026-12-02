/**
 * Shared fixtures and helpers for the end-to-end suite.
 *
 * - `test` gives every test its own client IP (CF-Connecting-IP), so the
 *   per-IP auth rate limiter (20 sign-in requests a minute, enforced by the
 *   local runtime too) never trips across a whole run.
 * - Users are created through the real auth API with `page.request`, which
 *   shares the browser context's cookies: after `createUser(page)` the page
 *   is signed in. Sign-in is passwordless, so the helpers ask for a sign-in
 *   email and read its code (or link) from the dev server's in-memory
 *   mailbox (DEV_MAILBOX=1 in .dev.vars.e2e).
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
 * Done for today asks "Leaving early?" only before the scheduled end.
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

/** An email as the dev mailbox returns it (the sign-in email has a link and a code). */
export interface SentEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * The newest email sent to `to` (and different from `previous`, when given),
 * from the dev server's in-memory mailbox (DEV_MAILBOX=1 in .dev.vars.e2e).
 * Emails are sent after the response, so this polls briefly.
 */
export async function latestEmail(
  request: APIRequestContext,
  to: string,
  previous?: SentEmail,
): Promise<SentEmail> {
  let email: SentEmail | undefined;
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/auth/dev-mailbox?to=${encodeURIComponent(to)}`);
        if (!res.ok()) return false;
        email = (await res.json()) as SentEmail;
        return email.text !== previous?.text;
      },
      { message: `an email to ${to}` },
    )
    .toBe(true);
  if (!email) throw new Error(`No email to ${to}`);
  return email;
}

/** The sign-in link and code in a sign-in email. */
export function signInDetails(email: SentEmail): { link: string; code: string } {
  const link = /Link: (\S+)/.exec(email.text)?.[1];
  const code = /Code: (\d{6})/.exec(email.text)?.[1];
  if (!link || !code) throw new Error(`Not a sign-in email: ${email.text}`);
  return { link, code };
}

/** Asks for a sign-in email, as the sign-in and sign-up pages do. */
export async function requestSignInEmail(
  request: APIRequestContext,
  user: Pick<TestUser, "email"> & { name?: string },
): Promise<SentEmail> {
  // Read the mailbox first, so a stale email from earlier isn't mistaken for this one.
  const before = await request.get(`/api/auth/dev-mailbox?to=${encodeURIComponent(user.email)}`);
  const previous = before.ok() ? ((await before.json()) as SentEmail) : undefined;
  await ok(
    await request.post("/api/auth/sign-in/magic-link", {
      headers: originHeaders(),
      data: { email: user.email, name: user.name, callbackURL: "/now" },
    }),
    "request sign-in email",
  );
  return latestEmail(request, user.email, previous);
}

/**
 * Signs `request`'s cookie jar in by emailed code, creating the account
 * (named `user.name`) the first time.
 */
export async function signIn(
  request: APIRequestContext,
  user: Pick<TestUser, "email"> & { name?: string },
): Promise<void> {
  const { code } = signInDetails(await requestSignInEmail(request, user));
  await ok(
    await request.post("/api/auth/sign-in/email-otp", {
      headers: originHeaders(),
      data: { email: user.email, otp: code, name: user.name },
    }),
    "sign in with code",
  );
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

export async function requestCodeThroughUi(
  page: Page,
  user: Pick<TestUser, "email">,
): Promise<SentEmail> {
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const before = await page.request.get(
    `/api/auth/dev-mailbox?to=${encodeURIComponent(user.email)}`,
  );
  const previous = before.ok() ? ((await before.json()) as SentEmail) : undefined;
  await page.getByLabel("Email").fill(user.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("We sent a link and a 6-digit code to")).toBeVisible();
  return latestEmail(page.request, user.email, previous);
}

/** Signs in on the sign-in page by typing the emailed code. */
export async function signInThroughUi(page: Page, user: Pick<TestUser, "email">): Promise<void> {
  const email = await requestCodeThroughUi(page, user);
  // Six digits sign in without pressing the button.
  await page.getByLabel("Code").fill(signInDetails(email).code);
}
