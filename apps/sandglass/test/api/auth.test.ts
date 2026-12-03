import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import type { AccountsApi } from "@workspace/accounts/service";
import { FAKE_COOKIE_NAME } from "@workspace/accounts/testing";
import { describe, expect, it } from "vitest";
import type { MeDto } from "../../src/shared/api";
import { app } from "../../src/worker/app";
import { ORIGIN, rawFetch, signInAs, signUp, TestClient } from "../helpers";

const cookieOf = (client: TestClient) =>
  [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; ");

/** Runs a request against the app with ACCOUNTS swapped for `service`. */
async function withService(service: Partial<AccountsApi>, request: Request): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await app.fetch(request, { ...env, ACCOUNTS: service as AccountsApi }, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const real = { kind: async () => "accounts" as const };

describe("central login", () => {
  it("answers /api/auth/session with the user, or null", async () => {
    expect(await new TestClient().json("GET", "/api/auth/session")).toEqual({ user: null });
    const client = await signUp("Sam");
    const { user } = await client.json<{ user: MeDto["user"] }>("GET", "/api/auth/session");
    expect(user).toMatchObject({ name: "Sam", email: client.email });
    expect((await client.json<MeDto>("GET", "/api/me")).user).toEqual(user);
  });

  it("sends Sign in to the central login page, back to this origin and a safe path", async () => {
    const login = (query: string, headers: Record<string, string> = {}) =>
      withService(real, new Request(`${ORIGIN}/api/auth/login${query}`, { headers }));

    let res = await login("?next=%2Fhistory%3Fweek%3D2");
    expect(res.status).toBe(302);
    let target = new URL(res.headers.get("Location") ?? "");
    expect(`${target.origin}${target.pathname}`).toBe("https://accounts.test/login");
    expect(target.searchParams.get("return_to")).toBe(`${ORIGIN}/history?week=2`);

    res = await login("?mode=signup");
    target = new URL(res.headers.get("Location") ?? "");
    expect(target.searchParams.get("return_to")).toBe(`${ORIGIN}/`);
    expect(target.searchParams.get("mode")).toBe("signup");

    for (const next of ["https://evil.example/x", "//evil.example", "/\\\\evil.example"]) {
      res = await login(`?next=${encodeURIComponent(next)}`, { Host: "evil.example" });
      target = new URL(res.headers.get("Location") ?? "");
      expect(target.searchParams.get("return_to")).toBe(`${ORIGIN}/`);
    }
  });

  it("forwards old emailed links to the central confirm page", async () => {
    const res = await withService(real, new Request(`${ORIGIN}/api/auth/confirm`));
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://accounts.test/auth/confirm");
  });

  it("uses the dev sign-in form while the fake is bound, and only then", async () => {
    const res = await rawFetch("/api/auth/login?next=%2Fsettings");
    expect(res.headers.get("Location")).toBe("/api/auth/dev-login?next=%2Fsettings");
    // The page overrides the app's Referrer-Policy: no-referrer, under which
    // browsers would post the form with `Origin: null`.
    const page = await rawFetch("/api/auth/dev-login?next=%2Fsettings");
    expect(await page.text()).toContain('<meta name="referrer" content="same-origin">');

    const email = `dev-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const form = await rawFetch("/api/auth/dev-login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: new URLSearchParams({ email, name: "Dev Person", next: "/settings" }),
    });
    expect(form.status).toBe(303);
    expect(form.headers.get("Location")).toBe("/settings");
    const [cookie = ""] = form.headers.getSetCookie();
    expect(cookie.startsWith(`${FAKE_COOKIE_NAME}=`)).toBe(true);
    const me = await rawFetch("/api/me", { headers: { Cookie: cookie.split(";")[0] ?? "" } });
    expect(((await me.json()) as MeDto).user).toMatchObject({ email, name: "Dev Person" });

    const hidden = await withService(real, new Request(`${ORIGIN}/api/auth/dev-login`));
    expect(hidden.status).toBe(404);
  });

  it("relays a renewed session cookie", async () => {
    const client = new TestClient();
    await signInAs(client, `renew-${crypto.randomUUID().slice(0, 8)}@example.com`, "Rae", {
      renew: true,
    });
    for (const path of ["/api/me", "/api/now", "/api/auth/session"]) {
      const res = await client.request("GET", path);
      expect(res.status).toBe(200);
      const renewed = res.headers.getSetCookie().some((c) => c.startsWith(`${FAKE_COOKIE_NAME}=`));
      expect({ path, renewed }).toEqual({ path, renewed: true });
    }
  });

  it("signs out suite-wide and relays the expiring cookie", async () => {
    const client = await signUp();
    const other = new TestClient();
    for (const [name, value] of client.cookies) other.cookies.set(name, value);
    const res = await client.request("POST", "/api/auth/sign-out");
    expect(res.status).toBe(200);
    const expiring = res.headers.getSetCookie().find((c) => c.startsWith(`${FAKE_COOKIE_NAME}=`));
    expect(expiring).toMatch(/Max-Age=0/);
    expect((await client.request("GET", "/api/me")).status).toBe(401);
    expect((await other.request("GET", "/api/me")).status).toBe(401);
  });

  it("renames the account", async () => {
    const client = await signUp("Old Name");
    const { user } = await client.json<{ user: MeDto["user"] }>("POST", "/api/auth/update-user", {
      name: "New Name",
    });
    expect(user.name).toBe("New Name");
    expect((await client.json<MeDto>("GET", "/api/me")).user.name).toBe("New Name");
    await new TestClient().error("POST", "/api/auth/update-user", { name: "Anyone" }, 401);
  });

  it("answers 503, not signed out, when the accounts service fails", async () => {
    const broken = {
      ...real,
      getSession: async () => {
        throw new Error("Worker not found");
      },
    };
    const res = await withService(broken, new Request(`${ORIGIN}/api/now`));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "accounts_unavailable" } });
  });

  it("serves none of the old sign-in endpoints itself", async () => {
    for (const [method, path] of [
      ["POST", "/api/auth/sign-in/magic-link"],
      ["POST", "/api/auth/sign-in/email-otp"],
      ["POST", "/api/auth/confirm-link"],
      ["GET", "/api/auth/get-session"],
      ["GET", "/api/auth/dev-mailbox?to=x@example.com"],
    ] as const) {
      const res = await new TestClient().request(
        method,
        path,
        method === "POST" ? { email: "x@example.com" } : undefined,
      );
      expect({ path, status: res.status }).toEqual({ path, status: 404 });
    }
  });
});

describe("requests from other sites", () => {
  it("can't write, sibling apps included", async () => {
    const client = await signUp();
    const before = await client.json<MeDto>("GET", "/api/me");
    const attempts: Record<string, string>[] = [
      { Origin: "https://evil.example" },
      { Origin: "https://tidemark.deskdrawer.work", "Sec-Fetch-Site": "same-site" },
      { "Sec-Fetch-Site": "cross-site" },
    ];
    for (const headers of attempts) {
      for (const [method, path] of [
        ["PATCH", "/api/settings"],
        ["POST", "/api/auth/sign-out"],
        ["POST", "/api/auth/update-user"],
      ] as const) {
        const res = await rawFetch(path, {
          method,
          headers: { ...headers, Cookie: cookieOf(client), "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Mallory", timeZone: "UTC" }),
        });
        expect({ method, path, status: res.status }).toEqual({ method, path, status: 403 });
      }
    }
    const after = await client.json<MeDto>("GET", "/api/me");
    expect(after.user.name).toBe(before.user.name);
    expect(after.settings.timeZone).toBe(before.settings.timeZone);
  });

  /** A GET carrying the session cookie, as a sibling app's page would send it. */
  const siblingGet = (client: TestClient, path: string) =>
    rawFetch(path, { headers: { Cookie: cookieOf(client), "Sec-Fetch-Site": "same-site" } });

  const count = async (table: string, userId: string) =>
    (
      await env.DB.prepare(`select count(*) as n from ${table} where user_id = ?`)
        .bind(userId)
        .first<{ n: number }>()
    )?.n;

  it("GETs create nothing for a user who never opened Sandglass", async () => {
    const client = new TestClient();
    const user = await signInAs(client, `fresh-${crypto.randomUUID().slice(0, 8)}@example.com`);
    for (const path of [
      "/api/me",
      "/api/now",
      "/api/tags",
      "/api/allowances",
      "/api/days/2026-12-01",
      "/api/stats?range=week",
      "/api/data/export",
    ]) {
      expect({ path, status: (await siblingGet(client, path)).status }).toEqual({
        path,
        status: 200,
      });
    }
    for (const table of ["settings", "tags", "allowances"]) {
      expect({ table, n: await count(table, user.id) }).toEqual({ table, n: 0 });
    }
    // Sandglass's own pages do create them.
    await client.json<MeDto>("GET", "/api/me");
    expect(await count("settings", user.id)).toBe(1);
    expect(await count("tags", user.id)).toBeGreaterThan(0);
  });

  it("GETs don't count as the app being opened", async () => {
    const client = await signUp();
    const { user } = await client.json<MeDto>("GET", "/api/me");
    await env.DB.prepare("update settings set last_active_at = 1 where user_id = ?")
      .bind(user.id)
      .run();
    expect((await siblingGet(client, "/api/me")).status).toBe(200);
    const row = await env.DB.prepare(
      "select last_active_at as active from settings where user_id = ?",
    )
      .bind(user.id)
      .first<{ active: number }>();
    expect(row?.active).toBe(1);
  });
});
