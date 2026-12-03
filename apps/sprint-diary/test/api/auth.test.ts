/**
 * Sign-in through the central accounts service (the fake, in tests): what
 * Sprint Diary still does itself. Sign-in, email and cookie tests live in
 * apps/accounts/test.
 */
import { env } from "cloudflare:workers";
import type { AccountsApi } from "@workspace/accounts/service";
import { FAKE_COOKIE_NAME } from "@workspace/accounts/testing";
import { describe, expect, it } from "vitest";
import type { MeDto, TeamDetailDto } from "../../src/shared/api-types";
import { app } from "../../src/worker/app";
import {
  accounts,
  createTeam,
  joinTeam,
  ORIGIN,
  rawFetch,
  signInAs,
  signUp,
  TestClient,
} from "../helpers";

const PROTECTED: [string, string][] = [
  ["GET", "/api/me"],
  ["POST", "/api/teams"],
  ["GET", "/api/teams/x"],
  ["GET", "/api/invites/x"],
  ["GET", "/api/sprints/x"],
  ["POST", "/api/sprints/x/entries"],
  ["PATCH", "/api/entries/x"],
  ["DELETE", "/api/links/x"],
];

const userRow = (id: string) =>
  env.DB.prepare("select name, email, email_verified as verified from users where id = ?")
    .bind(id)
    .first<{ name: string; email: string; verified: number }>();

/** Runs a request against the app with ACCOUNTS swapped for `service`. */
async function withService(service: Partial<AccountsApi>, request: Request): Promise<Response> {
  return app.fetch(request, { ...env, ACCOUNTS: service as AccountsApi });
}

describe("authentication", () => {
  it.each(PROTECTED)("%s %s needs a session", async (method, path) => {
    const res = await new TestClient().request(method, path, method === "GET" ? undefined : {});
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
  });

  it("answers 503, not signed out, when the accounts service fails", async () => {
    const broken = {
      kind: async () => "accounts" as const,
      getSession: async () => {
        throw new Error("Worker not found");
      },
    };
    const res = await withService(broken, new Request(`${ORIGIN}/api/me`));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "accounts_unavailable" } });
  });

  it("blocks cross-origin and cross-site writes, sibling apps included", async () => {
    const client = await signUp("Kept");
    const cookie = client.cookieHeader();
    for (const headers of [
      { Origin: "https://evil.example" },
      { Origin: "https://tidemark.deskdrawer.work", "Sec-Fetch-Site": "same-site" },
      { "Sec-Fetch-Site": "cross-site" },
    ]) {
      for (const [method, path] of [
        ["POST", "/api/teams"],
        ["POST", "/api/auth/sign-out"],
        ["POST", "/api/auth/update-user"],
      ] as const) {
        const res = await rawFetch(path, {
          method,
          headers: { ...headers, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Mallory" }),
        });
        expect({ method, path, status: res.status }).toEqual({ method, path, status: 403 });
      }
    }
    expect((await client.json<MeDto>("GET", "/api/me")).user.name).toBe("Kept");
  });

  it("serves none of the old sign-in endpoints itself", async () => {
    for (const [method, path] of [
      ["POST", "/api/auth/sign-in/magic-link"],
      ["POST", "/api/auth/sign-in/email-otp"],
      ["POST", "/api/auth/confirm-link"],
      ["GET", "/api/auth/get-session"],
      ["GET", "/api/auth/magic-link/verify?token=x"],
      ["GET", "/api/config"],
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

describe("central login", () => {
  it("sends Sign in to the central login page, back to this origin and a safe path", async () => {
    const real = { kind: async () => "accounts" as const };
    const res = await withService(
      real,
      new Request(`${ORIGIN}/api/auth/login?next=%2Fteams%2Fabc%3Fx%3D1&mode=signup`),
    );
    expect(res.status).toBe(302);
    const target = new URL(res.headers.get("Location") ?? "");
    expect(`${target.origin}${target.pathname}`).toBe("https://accounts.test/login");
    expect(target.searchParams.get("return_to")).toBe(`${ORIGIN}/teams/abc?x=1`);
    expect(target.searchParams.get("mode")).toBe("signup");

    const evil = await withService(
      real,
      new Request(`${ORIGIN}/api/auth/login?next=${encodeURIComponent("//evil.example")}`),
    );
    const back = new URL(evil.headers.get("Location") ?? "");
    expect(back.searchParams.get("return_to")).toBe(`${ORIGIN}/`);
  });

  it("forwards old emailed links to the central confirm page", async () => {
    const res = await withService(
      { kind: async () => "accounts" as const },
      new Request(`${ORIGIN}/api/auth/confirm`),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://accounts.test/auth/confirm");
  });

  it("uses the dev sign-in form while the fake is bound", async () => {
    const res = await rawFetch("/api/auth/login?next=%2Fteams", { redirect: "manual" });
    expect(res.headers.get("Location")).toBe("/api/auth/dev-login?next=%2Fteams");
    // The page overrides the API's no-referrer policy, so the browser posts
    // the form with a real Origin that sameOriginOnly accepts.
    const page = await rawFetch("/api/auth/dev-login?next=%2Fteams");
    expect(await page.text()).toContain('<meta name="referrer" content="same-origin">');
  });

  it("relays a renewed session cookie", async () => {
    const client = new TestClient();
    await signInAs(client, `renew-${crypto.randomUUID().slice(0, 8)}@example.com`, "Rae", {
      renew: true,
    });
    const res = await client.request("GET", "/api/me");
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${FAKE_COOKIE_NAME}=`))).toBe(true);
  });

  it("signs out suite-wide and relays the expiring cookie", async () => {
    const client = await signUp();
    const copy = new TestClient();
    for (const [name, value] of client.cookies) copy.cookies.set(name, value);
    const res = await client.request("POST", "/api/auth/sign-out");
    expect(res.status).toBe(200);
    const expiring = res.headers.getSetCookie().find((c) => c.startsWith(`${FAKE_COOKIE_NAME}=`));
    expect(expiring).toMatch(/Max-Age=0/);
    expect((await copy.request("GET", "/api/me")).status).toBe(401);
  });
});

describe("the users projection", () => {
  it("creates the signed-in user's row on first use, verified", async () => {
    const client = new TestClient();
    const email = `new-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const user = await signInAs(client, email, "Newcomer");
    expect(await userRow(user.id)).toBeNull();
    await client.json<MeDto>("GET", "/api/me");
    expect(await userRow(user.id)).toEqual({ name: "Newcomer", email, verified: 1 });
  });

  it("lets foreign keys hold: a new user can create and join teams", async () => {
    const admin = await signUp("Admin");
    const team = await createTeam(admin, "Projected");
    const member = await signUp("Member");
    await joinTeam(member, admin, team.id);
    const detail = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members.map((m) => m.name).sort()).toEqual(["Admin", "Member"]);
  });

  it("picks up a rename made anywhere in the suite on the next request", async () => {
    const admin = await signUp("Before");
    const team = await createTeam(admin);
    // Renamed through the accounts service directly (another app, say).
    const { cookie } = await accounts.devSignIn(admin.email);
    await accounts.updateName(cookie, "After");
    const detail = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members[0]?.name).toBe("After");
  });

  it("renames through /api/auth/update-user, and team pages show it", async () => {
    const admin = await signUp("Old Name");
    const team = await createTeam(admin);
    const { user } = await admin.json<{ user: MeDto["user"] }>("POST", "/api/auth/update-user", {
      name: "  New Name  ",
    });
    expect(user.name).toBe("New Name");
    const detail = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members[0]?.name).toBe("New Name");
  });

  it("frees an address held by a stale local row (a restarted fake)", async () => {
    const email = `stale-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const now = Date.now();
    await env.DB.prepare(
      "insert into users (id, name, email, email_verified, created_at, updated_at) values (?, 'Old', ?, 1, ?, ?)",
    )
      .bind(`stale-${crypto.randomUUID()}`, email, now, now)
      .run();
    const client = new TestClient();
    const user = await signInAs(client, email, "Fresh");
    expect((await client.request("GET", "/api/me")).status).toBe(200);
    expect(await userRow(user.id)).toMatchObject({ email, name: "Fresh" });
  });
});
