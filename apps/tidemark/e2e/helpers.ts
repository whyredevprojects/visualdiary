/**
 * Shared fixtures and helpers for the end-to-end suite.
 *
 * - `test` gives every test its own client IP (CF-Connecting-IP), so the
 *   per-IP auth rate limiter (20 credential requests a minute, enforced by
 *   the local runtime too) never trips across a whole run.
 * - Users are created through the real auth API with `page.request`, which
 *   shares the browser context's cookies: after `createUser(page)` the page
 *   is signed in.
 */

import {
  type APIRequestContext,
  type APIResponse,
  test as base,
  expect,
  type Page,
} from "@playwright/test";
import type {
  DayDto,
  EntryDto,
  MeDto,
  ReviewDetailDto,
  SettingsDto,
  TodayDto,
} from "../src/shared/api";
import type { EntryType, Weekday } from "../src/shared/domain";
import type { SaveEntryInput, UpdateSettingsInput } from "../src/shared/schemas";

export { expect };

/** Matches playwright.config.ts (timezoneId). */
export const TIME_ZONE = "Europe/Amsterdam";
export const ALL_DAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 7];

/** A random private client IP; collisions within a minute are vanishingly rare. */
function randomIp(): string {
  const byte = () => Math.floor(Math.random() * 254) + 1;
  return `10.${byte()}.${byte()}.${byte()}`;
}

export interface TestUser {
  name: string;
  email: string;
  password: string;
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
  return {
    name: `E2E ${label}`,
    email: `e2e-${label}-${id}@example.com`,
    password: `correct-horse-${id}`,
  };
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

/** Sign-up then sign-in, as the browser app does (sign-up doesn't start a session). */
export async function signUpAndIn(request: APIRequestContext, user: TestUser): Promise<void> {
  await ok(
    await request.post("/api/auth/sign-up/email", {
      headers: originHeaders(),
      data: { name: user.name, email: user.email, password: user.password },
    }),
    "sign-up",
  );
  await signIn(request, user);
}

export async function signIn(
  request: APIRequestContext,
  user: Pick<TestUser, "email" | "password">,
): Promise<void> {
  await ok(
    await request.post("/api/auth/sign-in/email", {
      headers: originHeaders(),
      data: { email: user.email, password: user.password },
    }),
    "sign-in",
  );
}

export interface SetupOptions {
  /** Defaults to every day, so "yesterday" is always the last working day. */
  workingDays?: Weekday[];
  settings?: UpdateSettingsInput;
  onboarded?: boolean;
}

/**
 * Creates a user in `request`'s cookie jar with explicit settings (the test
 * time zone, working days) and onboarding done, and returns the user.
 */
export async function setupUser(
  request: APIRequestContext,
  options: SetupOptions & { user?: TestUser } = {},
): Promise<TestUser> {
  const user = options.user ?? newUser();
  await signUpAndIn(request, user);
  await api<SettingsDto>(request, "PATCH", "/settings", {
    timeZone: TIME_ZONE,
    workingDays: options.workingDays ?? ALL_DAYS,
    ...options.settings,
  });
  if (options.onboarded !== false) await api(request, "POST", "/settings/onboarded");
  return user;
}

/** Signs the page's context in as a new, onboarded user. */
export function createUser(page: Page, options: SetupOptions = {}): Promise<TestUser> {
  return setupUser(page.request, options);
}

export const getToday = (request: APIRequestContext) => api<TodayDto>(request, "GET", "/today");
export const getMe = (request: APIRequestContext) => api<MeDto>(request, "GET", "/me");
export const getDay = (request: APIRequestContext, date: string) =>
  api<DayDto>(request, "GET", `/days/${date}`);

export function putEntry(
  request: APIRequestContext,
  date: string,
  type: EntryType,
  input: Partial<SaveEntryInput> & Pick<SaveEntryInput, "status">,
): Promise<EntryDto> {
  return api<EntryDto>(request, "PUT", `/days/${date}/${type}`, input);
}

export const getReview = (request: APIRequestContext, key: string) =>
  api<ReviewDetailDto>(request, "GET", `/reviews/week/${key}`);

/** YYYY-MM-DD arithmetic on calendar dates (no time zones involved). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday of a YYYY-MM-DD date: Monday 1 … Sunday 7. */
export function isoWeekday(date: string): Weekday {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (day === 0 ? 7 : day) as Weekday;
}

/* ── UI helpers ─────────────────────────────────────────────────────── */

/** The answer field of the current write step (wa-textarea, labelled by its prompt). */
export function answerField(page: Page, prompt: string) {
  return page.getByRole("textbox", { name: prompt });
}

/** Fills the answer for `prompt`, then presses Next. */
export async function answerStep(page: Page, prompt: string, text: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: prompt })).toBeVisible();
  await answerField(page, prompt).fill(text);
  await page.getByRole("button", { name: "Next" }).click();
}

/** The quiet autosave status line under the write and review forms. */
export function saveStatus(page: Page) {
  return page.locator(".tm-status");
}

export async function signInThroughUi(
  page: Page,
  user: Pick<TestUser, "email" | "password">,
): Promise<void> {
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
