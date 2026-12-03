import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import type { DevSignInOptions, FakeAccountsApi } from "@workspace/accounts/service";
import { vi } from "vitest";
import type { ApiErrorBody, EntryDto, SettingsDto } from "../src/shared/api";
import type { EntryType } from "../src/shared/domain";
import type { SaveEntryInput } from "../src/shared/schemas";
import { app } from "../src/worker/app";

declare global {
  namespace Cloudflare {
    // Types `exports.default` from "cloudflare:workers" as our Worker.
    interface GlobalProps {
      mainModule: typeof import("../src/worker/index");
    }
  }
}

export const ORIGIN = "https://tidemark.test";

/*
 * Requests go straight to the Hono app in this isolate (not through the
 * runtime's service binding), so module-level test seams such as
 * setCoachModelFactory apply. waitUntil work is awaited before returning.
 */
async function dispatch(request: Request): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await app.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** Sends a raw request to the Worker, with no cookies or default headers. */
export function rawFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return dispatch(new Request(`${ORIGIN}${path}`, init));
}

let ipCounter = 0;

/** A browser-like client: keeps cookies and sends a same-origin `Origin` header. */
export class TestClient {
  readonly cookies = new Map<string, string>();
  private readonly ip = `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    const headers = new Headers({ Origin: ORIGIN, "CF-Connecting-IP": this.ip });
    if (body !== undefined) headers.set("Content-Type", "application/json");
    if (this.cookies.size > 0) {
      headers.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    const res = await dispatch(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    );
    for (const cookie of res.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (value === "" || /max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  async json<T>(method: string, path: string, body?: unknown, expectStatus = 200): Promise<T> {
    const res = await this.request(method, path, body);
    const text = await res.text();
    if (res.status !== expectStatus) {
      throw new Error(`${method} ${path} → ${res.status} (expected ${expectStatus}): ${text}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Asserts the status and returns the error body. */
  async error(method: string, path: string, body: unknown, status: number): Promise<ApiErrorBody> {
    return this.json<ApiErrorBody>(method, path, body, status);
  }
}

let userCounter = 0;

/** Signs up a fresh user (in UTC, Mon–Fri) and returns a client holding their session. */
export async function signUp(
  name = `User ${++userCounter}`,
): Promise<TestClient & { email: string }> {
  const client = new TestClient();
  const email = `user${userCounter}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await signInAs(client, email, name);
  await client.json<SettingsDto>("PATCH", "/api/settings", { timeZone: "UTC" });
  return Object.assign(client, { email });
}

/** The fake accounts service bound in tests (vitest.config.ts). */
export const accounts = env.ACCOUNTS as FakeAccountsApi;

/**
 * Signs `client` in as `email` (creating the account if new) through the
 * fake accounts service, as the central login page would, and gives it the
 * session cookie.
 */
export async function signInAs(
  client: TestClient,
  email: string,
  name?: string,
  options: Omit<DevSignInOptions, "name"> = {},
): Promise<{ id: string; email: string; name: string }> {
  const session = await accounts.devSignIn(email, { ...options, ...(name ? { name } : {}) });
  const eq = session.cookie.indexOf("=");
  client.cookies.set(session.cookie.slice(0, eq), session.cookie.slice(eq + 1));
  return session.user;
}

/** Freezes `Date` (only) at an instant; timers keep running. */
export function setNow(iso: string): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

export function resetNow(): void {
  vi.useRealTimers();
}

export function saveEntry(
  client: TestClient,
  date: string,
  type: EntryType,
  input: Partial<SaveEntryInput> = {},
  expectStatus = 200,
): Promise<EntryDto> {
  return client.json<EntryDto>(
    "PUT",
    `/api/days/${date}/${type}`,
    { wentWell: "Shipped the export fix", status: "done", ...input },
    expectStatus,
  );
}

/** The signed-in user's id, from the app's session endpoint. */
export async function userIdOf(client: TestClient): Promise<string> {
  const session = await client.json<{ user: { id: string } | null }>("GET", "/api/auth/session");
  if (!session.user) throw new Error("Not signed in");
  return session.user.id;
}
