// Sign-in on the login origin (moved from apps/sprint-diary/test/api/auth.test.ts).
import { env } from "cloudflare:workers";
import { DISABLED_AUTH_PATHS } from "@workspace/accounts/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../../src/worker/app";
import { getAuth } from "../../src/worker/auth";
import {
  Browser,
  issueSignInCode,
  nextIp,
  ORIGIN,
  SESSION_COOKIE,
  signedIn,
  uniqueEmail,
} from "../helpers";

describe("signing in with a code", () => {
  it("creates the account the first time and answers only the address", async () => {
    const browser = new Browser();
    const email = uniqueEmail();
    expect(await browser.me()).toBeNull();
    const res = await browser.enterCode(email, await issueSignInCode(email), { name: "Ann" });
    expect(res.status).toBe(200);
    // The session token stays out of page scripts' reach: only the cookie carries it.
    expect(await res.json()).toEqual({ email });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await browser.me()).toMatchObject({ name: "Ann", email });
  });

  it("signs the same account in again, on another device", async () => {
    const user = await signedIn("Returning");
    const fresh = await signedIn(undefined, user.email);
    expect(await fresh.me()).toMatchObject({ email: user.email, name: "Returning" });
  });

  it("stores emails lower-cased", async () => {
    const email = uniqueEmail("Mixed");
    const browser = await signedIn("Mix", email);
    expect((await browser.me())?.email).toBe(email.toLowerCase());
  });

  it("rejects a wrong code with 400 and no session, in the API's error shape", async () => {
    const email = uniqueEmail("wrong");
    const code = await issueSignInCode(email);
    const browser = new Browser();
    const res = await browser.enterCode(email, code === "000000" ? "111111" : "000000");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "INVALID_OTP" } });
    expect(await browser.me()).toBeNull();
  });

  it("rejects a code for an address that was never sent one", async () => {
    const res = await new Browser().enterCode(uniqueEmail("nobody"), "123456");
    expect(res.status).toBe(400);
  });
});

describe("the session cookie", () => {
  it("is the suite's cookie, set for the whole domain", async () => {
    const email = uniqueEmail("cookie");
    const res = await new Browser().enterCode(email, await issueSignInCode(email));
    const [cookie] = res.headers.getSetCookie().filter((c) => c.includes("session_token"));
    expect(cookie).toMatch(
      /^__Secure-deskdrawer\.session_token=[^;]+; Max-Age=2592000; Domain=deskdrawer\.work; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
    );
  });

  it("is host-only without COOKIE_DOMAIN, and unprefixed on plain-http local dev", async () => {
    const local = { ...env, BETTER_AUTH_URL: "http://localhost:5176", COOKIE_DOMAIN: "" };
    const email = uniqueEmail("local");
    const otp = await getAuth(local).api.createVerificationOTP({
      body: { email, type: "sign-in" },
    });
    const res = await app.fetch(
      new Request("http://localhost:5176/api/auth/sign-in/email-otp", {
        method: "POST",
        headers: {
          Origin: "http://localhost:5176",
          "Content-Type": "application/json",
          "CF-Connecting-IP": nextIp(),
        },
        body: JSON.stringify({ email, otp }),
      }),
      local,
    );
    expect(res.status).toBe(200);
    const [cookie] = res.headers.getSetCookie();
    expect(cookie).toMatch(
      /^deskdrawer\.session_token=[^;]+; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax$/,
    );
  });

  it("is Secure and __Secure- prefixed when BETTER_AUTH_URL is unset", async () => {
    const { BETTER_AUTH_URL: _omit, ...rest } = env;
    const email = uniqueEmail("nourl");
    const browser = await signedIn(undefined, email, rest as typeof env);
    expect([...browser.cookies.keys()]).toContain(SESSION_COOKIE);
  });

  it("API responses carry HSTS", async () => {
    const res = await new Browser().fetch("/api/auth/session");
    expect(res.headers.get("Strict-Transport-Security")).toMatch(/max-age=/);
  });
});

describe("signing out", () => {
  it("ends the session, suite-wide, and expires the cookie", async () => {
    const user = await signedIn("Leaving");
    const stolen = user.cookieHeader();
    const res = await user.fetch("/api/auth/sign-out", { method: "POST", body: {} });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.getSetCookie()).toContain(
      `${SESSION_COOKIE}=; Max-Age=0; Domain=deskdrawer.work; Path=/; HttpOnly; Secure; SameSite=Lax`,
    );
    expect(await user.me()).toBeNull();
    // A copy of the cookie taken before sign-out is dead too.
    const copy = new Browser();
    copy.cookies.set(SESSION_COOKIE, stolen.split("=").slice(1).join("="));
    expect(await copy.me()).toBeNull();
  });

  it("refuses a cross-site sign-out", async () => {
    const user = await signedIn("Kept");
    const res = await user.fetch("/api/auth/sign-out", {
      method: "POST",
      body: {},
      headers: { Origin: "https://tidemark.deskdrawer.work", "Sec-Fetch-Site": "same-site" },
    });
    expect(res.status).toBe(403);
    expect(await user.me()).not.toBeNull();
  });

  it("is never throttled", async () => {
    const user = await signedIn("Leaver");
    for (let i = 0; i < 25; i++) {
      const res = await user.fetch("/api/auth/sign-out", { method: "POST", body: {} });
      expect(res.status).not.toBe(429);
    }
  });
});

describe("throttling", () => {
  it("rate-limits repeated code attempts from one IP", async () => {
    const browser = new Browser();
    const statuses: number[] = [];
    // The limiter's 60 s windows are aligned to the wall clock, so a burst can
    // straddle a boundary. 2 * limit + 1 attempts always put more than the
    // limit (20) into one window; stop at the first 429.
    for (let i = 0; i < 41 && !statuses.includes(429); i++) {
      const res = await browser.enterCode(uniqueEmail("brute"), "123456");
      statuses.push(res.status);
      if (res.status === 429) {
        expect(await res.json()).toMatchObject({ error: { code: "rate_limited" } });
      } else await res.text();
    }
    expect(statuses).toContain(429);
  });

  it("rate-limits IPv6 clients by /64, so rotating addresses doesn't help", async () => {
    const statuses: number[] = [];
    for (let i = 1; i <= 41 && !statuses.includes(429); i++) {
      const res = await new Browser().fetch("/api/auth/sign-in/email-otp", {
        method: "POST",
        headers: { "CF-Connecting-IP": `2001:db8:5:6::${i.toString(16)}` },
        body: { email: uniqueEmail("v6"), otp: "123456" },
      });
      statuses.push(res.status);
      await res.text();
    }
    expect(statuses).toContain(429);
  });
});

describe("what isn't there", () => {
  it.each([
    "/api/auth/sign-up/email",
    "/api/auth/sign-in/email",
    "/api/auth/sign-in/social",
    "/api/auth/request-password-reset",
    "/api/auth/reset-password",
    "/api/auth/change-password",
    "/api/auth/get-session",
    "/api/auth/revoke-session",
    "/api/auth/revoke-other-sessions",
    "/api/auth/list-sessions",
    "/api/auth/email-otp/send-verification-otp",
    "/api/auth/email-otp/check-verification-otp",
    "/api/auth/forget-password/email-otp",
  ])("has no %s", async (path) => {
    const user = await signedIn("Prober");
    const res = await user.fetch(path, {
      method: "POST",
      body: { email: user.email, password: "correct horse battery", type: "sign-in" },
    });
    expect(res.status).toBe(404);
  });

  it("keeps every disabled path shut even when better-auth is called directly", async () => {
    const auth = getAuth(env);
    for (const path of DISABLED_AUTH_PATHS) {
      for (const method of ["GET", "POST"]) {
        const res = await auth.handler(
          new Request(`${ORIGIN}/api/auth${path}`, {
            method,
            headers: { Origin: ORIGIN, "Content-Type": "application/json" },
            ...(method === "POST" ? { body: JSON.stringify({ email: "x@example.com" }) } : {}),
          }),
        );
        expect(res.status, `${method} ${path}`).toBe(404);
      }
    }
  });

  it("has no dev mailbox outside local development", async () => {
    const res = await new Browser().fetch(`/api/auth/dev-mailbox?to=${uniqueEmail()}`);
    expect(res.status).toBe(404);
    const flagged = await new Browser({ ...env, DEV_MAILBOX: "1" }).fetch(
      "/api/auth/dev-mailbox?to=a@b.c",
    );
    expect(flagged.status).toBe(404);
  });

  it("treats a session of an unverified (password-era) user as no session", async () => {
    const user = await signedIn("Unproven");
    expect(await user.me()).not.toBeNull();
    await env.DB.prepare("update users set email_verified = 0 where email = ?")
      .bind(user.email)
      .run();
    expect(await user.me()).toBeNull();
  });
});

describe("ALLOWED_EMAIL_DOMAINS (one setting for the suite)", () => {
  const restricted = { ...env, ALLOWED_EMAIL_DOMAINS: " acme.com , Acme.IO " };

  // No email provider here: the (background) send fails after the response.
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("accepts an allowed domain (case-insensitive, trimmed list)", async () => {
    const acme = uniqueEmail("ok").replace("example.com", "ACME.io");
    const browser = new Browser(restricted);
    const res = await browser.enterCode(acme, await issueSignInCode(acme, restricted));
    expect(res.status).toBe(200);
    expect(
      (
        await new Browser(restricted).requestEmail(
          uniqueEmail("ok").replace("example.com", "acme.com"),
        )
      ).status,
    ).toBe(200);
  });

  it("refuses to email another domain, with a clear 400", async () => {
    for (const domain of ["evil.com", "sub.acme.com"]) {
      const res = await new Browser(restricted).requestEmail(
        uniqueEmail("no").replace("example.com", domain),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "domain_restricted" } });
    }
  });

  it("refuses a valid code from another domain", async () => {
    const outsider = uniqueEmail("out");
    const res = await new Browser(restricted).enterCode(
      outsider,
      await issueSignInCode(outsider, restricted),
    );
    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("CSRF", () => {
  it("better-auth rejects a cross-origin sign-in request", async () => {
    const res = await new Browser().fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
      body: { email: uniqueEmail() },
    });
    expect(res.status).toBe(403);
  });

  it("a sibling app's page can't request an email either", async () => {
    const res = await new Browser().fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: { Origin: "https://tidemark.deskdrawer.work" },
      body: { email: uniqueEmail() },
    });
    expect(res.status).toBe(403);
  });
});

describe("the account page's endpoints", () => {
  it("renames the signed-in account, trimmed, everywhere", async () => {
    const user = await signedIn("Before");
    const res = await user.fetch("/api/auth/update-user", {
      method: "POST",
      body: { name: "  After  " },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      user: { id: expect.any(String), email: user.email, name: "After" },
    });
    expect((await user.me())?.name).toBe("After");
  });

  it("refuses a bad name, no session, or another origin", async () => {
    const user = await signedIn("Kept");
    for (const name of ["   ", "x".repeat(81), 42]) {
      const res = await user.fetch("/api/auth/update-user", { method: "POST", body: { name } });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "invalid_name" } });
    }
    const anonymous = await new Browser().fetch("/api/auth/update-user", {
      method: "POST",
      body: { name: "Anyone" },
    });
    expect(anonymous.status).toBe(401);
    const sibling = await user.fetch("/api/auth/update-user", {
      method: "POST",
      headers: { Origin: "https://tidemark.deskdrawer.work" },
      body: { name: "Mallory" },
    });
    expect(sibling.status).toBe(403);
    expect((await user.me())?.name).toBe("Kept");
  });

  it("signs out everywhere: every session of the account ends", async () => {
    const here = await signedIn("Many");
    const phone = await signedIn(undefined, here.email);
    const res = await here.fetch("/api/auth/revoke-sessions", { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await phone.me()).toBeNull();
    expect(await here.me()).toBeNull();
    // The page's follow-up sign-out still expires this browser's cookie.
    const out = await here.fetch("/api/auth/sign-out", { method: "POST" });
    expect(out.status).toBe(200);
    expect(out.headers.getSetCookie().join()).toMatch(/Max-Age=0/i);
  });

  it("refuses sign-out-everywhere without a session or from another origin", async () => {
    expect(
      (await new Browser().fetch("/api/auth/revoke-sessions", { method: "POST" })).status,
    ).toBe(401);
    const user = await signedIn();
    const res = await user.fetch("/api/auth/revoke-sessions", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(await user.me()).not.toBeNull();
  });
});
