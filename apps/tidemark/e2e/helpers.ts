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
  await signIn(request, user);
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

/* ── Jottings ───────────────────────────────────────────────────────── */

type JottingDto = import("../src/shared/api").JottingDto;
type JottingSavedDto = import("../src/shared/api").JottingSavedDto;
type CreateJottingInput = import("../src/shared/schemas").CreateJottingInput;

/** Creates a jotting through the API (a fresh client id unless one is given). */
export function putJotting(
  request: APIRequestContext,
  input: CreateJottingInput & { id?: string },
): Promise<JottingSavedDto> {
  const { id = crypto.randomUUID(), ...body } = input;
  return api<JottingSavedDto>(request, "PUT", `/jottings/${id}`, body);
}

export const getJottings = (request: APIRequestContext, from: string, to = from) =>
  api<JottingDto[]>(request, "GET", `/jottings?from=${from}&to=${to}`);
