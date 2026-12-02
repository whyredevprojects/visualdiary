import { env } from "cloudflare:workers";
import { DISABLED_AUTH_PATHS } from "@workspace/accounts/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeDto } from "../../src/shared/api-types";
import { app } from "../../src/worker/app";
import { getAuth } from "../../src/worker/auth";
import { issueSignInCode, ORIGIN, rawFetch, signInWithCode, signUp, TestClient } from "../helpers";

const uniqueEmail = (prefix = "a") => `${prefix}-${crypto.randomUUID().slice(0, 8)}@example.com`;

describe("auth", () => {
  it("signs in with an emailed code, creating the account the first time", async () => {
    const client = new TestClient();
    const email = uniqueEmail();
    expect((await client.request("GET", "/api/me")).status).toBe(401);
    await signInWithCode(client, email, "Ann");
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.user).toMatchObject({ name: "Ann", email });
    expect(me.teams).toEqual([]);
  });

  it("signs the same account in again, on another device", async () => {
    const user = await signUp("Returning");
    const fresh = new TestClient();
    await signInWithCode(fresh, user.email);
    const me = await fresh.json<MeDto>("GET", "/api/me");
    expect(me.user).toMatchObject({ email: user.email, name: "Returning" });
  });

  it("stores emails lower-cased", async () => {
    const client = new TestClient();
    const email = uniqueEmail("Mixed");
    await signInWithCode(client, email, "Mix");
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.user.email).toBe(email.toLowerCase());
  });

  it("rejects a wrong code with 400 and no session", async () => {
    const email = uniqueEmail("wrong");
    const code = await issueSignInCode(email);
    const client = new TestClient();
    const res = await client.request("POST", "/api/auth/sign-in/email-otp", {
      email,
      otp: code === "000000" ? "111111" : "000000",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_OTP" });
    expect((await client.request("GET", "/api/me")).status).toBe(401);
  });

  it("rejects a code for an address that was never sent one", async () => {
    const res = await new TestClient().request("POST", "/api/auth/sign-in/email-otp", {
      email: uniqueEmail("nobody"),
      otp: "123456",
    });
    expect(res.status).toBe(400);
  });

  it("sign-out invalidates the session", async () => {
    const user = await signUp("Leaving");
    expect((await user.request("GET", "/api/me")).status).toBe(200);
    const res = await user.request("POST", "/api/auth/sign-out", {});
    expect(res.status).toBe(200);
    expect((await user.request("GET", "/api/me")).status).toBe(401);
  });

  it("sign-out also kills a stolen copy of the session cookie", async () => {
    const user = await signUp("Stolen");
    // A copy of the cookie jar taken before sign-out.
    const tokenOnly = user.cookieHeader((name) => name.endsWith("session_token"));
    expect(tokenOnly).toMatch(/session_token=/);
    await user.json("POST", "/api/auth/sign-out", {});
    const res = await rawFetch("/api/me", {
      headers: { Cookie: tokenOnly },
    });
    expect(res.status).toBe(401);
  });

  it("rate-limits repeated code attempts from one IP", async () => {
    const client = new TestClient();
    const statuses: number[] = [];
    // The limiter's 60 s windows are aligned to the wall clock, so a burst can
    // straddle a boundary. 2 * limit + 1 attempts always put more than the
    // limit (20) into one window; stop at the first 429.
    for (let i = 0; i < 41 && !statuses.includes(429); i++) {
      const res = await client.request("POST", "/api/auth/sign-in/email-otp", {
        email: uniqueEmail("brute"),
        otp: "123456",
      });
      statuses.push(res.status);
      await res.text();
    }
    expect(statuses).toContain(429);
  });

  it.each([
    "/api/auth/sign-up/email",
    "/api/auth/sign-in/email",
    "/api/auth/request-password-reset",
    "/api/auth/reset-password",
    "/api/auth/change-password",
    "/api/auth/set-password",
    "/api/auth/verify-password",
    "/api/auth/email-otp/send-verification-otp",
    "/api/auth/email-otp/check-verification-otp",
    "/api/auth/email-otp/verify-email",
    "/api/auth/email-otp/request-password-reset",
    "/api/auth/email-otp/reset-password",
    "/api/auth/forget-password/email-otp",
  ])("has no %s (passwords are gone)", async (path) => {
    const user = await signUp("Prober");
    const res = await user.request("POST", path, {
      email: user.email,
      password: "correct horse battery",
      newPassword: "correct horse battery",
      type: "sign-in",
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

  it("still issues codes server-side with those endpoints off", async () => {
    expect(await issueSignInCode(uniqueEmail("server"))).toMatch(/^\d{6}$/);
  });

  it("rate-limits IPv6 clients by /64, so rotating addresses doesn't help", async () => {
    const statuses: number[] = [];
    // The limiter's 60 s windows are aligned to the wall clock, so a burst can
    // straddle a boundary. 2 * limit + 1 attempts always put more than the
    // limit (20) into one window; stop at the first 429.
    for (let i = 1; i <= 41 && !statuses.includes(429); i++) {
      const res = await rawFetch("/api/auth/sign-in/email-otp", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": `2001:db8:5:6::${i.toString(16)}`,
        },
        body: JSON.stringify({ email: uniqueEmail("v6"), otp: "123456" }),
      });
      statuses.push(res.status);
      await res.text();
    }
    expect(statuses).toContain(429);
  });

  it("treats a session of an unverified (password-era) user as no session", async () => {
    const user = await signUp("Unproven");
    expect((await user.request("GET", "/api/me")).status).toBe(200);
    // E.g. a password session minted by a not-yet-updated Worker after the
    // passwordless migration ran.
    await env.DB.prepare("update users set email_verified = 0 where email = ?")
      .bind(user.email)
      .run();
    const res = await user.request("GET", "/api/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
  });

  it("has no dev mailbox outside local development", async () => {
    const res = await rawFetch(`/api/auth/dev-mailbox?to=${encodeURIComponent(uniqueEmail())}`);
    expect(res.status).toBe(404);
    const flagged = await app.fetch(new Request(`${ORIGIN}/api/auth/dev-mailbox?to=a@b.c`), {
      ...env,
      DEV_MAILBOX: "1",
    });
    expect(flagged.status).toBe(404);
  });
});

describe("ALLOWED_EMAIL_DOMAINS", () => {
  // The var is read when the auth instance is built, so drive the app with a
  // separate env object (getAuth caches per env object).
  const restricted = { ...env, ALLOWED_EMAIL_DOMAINS: " acme.com , Acme.IO " };
  let ip = 0;
  const post = (path: string, body: Record<string, unknown>) =>
    app.fetch(
      new Request(`${ORIGIN}${path}`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": `10.250.0.${++ip}`,
        },
        body: JSON.stringify(body),
      }),
      restricted,
    );
  const codeSignIn = async (email: string) =>
    post("/api/auth/sign-in/email-otp", {
      email,
      otp: await getAuth(restricted).api.createVerificationOTP({
        body: { email, type: "sign-in" },
      }),
    });

  // No email provider here: the (background) send fails after the response.
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("accepts an allowed domain (case-insensitive, trimmed list)", async () => {
    expect((await codeSignIn(uniqueEmail("ok").replace("example.com", "acme.com"))).status).toBe(
      200,
    );
    expect((await codeSignIn(uniqueEmail("ok").replace("example.com", "ACME.io"))).status).toBe(
      200,
    );
    expect(
      (
        await post("/api/auth/sign-in/magic-link", {
          email: uniqueEmail("ok").replace("example.com", "acme.com"),
          callbackURL: "/",
        })
      ).status,
    ).toBe(200);
  });

  it("refuses to email a sign-in link and code to another domain, with a clear 400", async () => {
    for (const domain of ["evil.com", "sub.acme.com"]) {
      const res = await post("/api/auth/sign-in/magic-link", {
        email: uniqueEmail("no").replace("example.com", domain),
        callbackURL: "/",
      });
      expect(res.status).toBe(400);
      expect(await res.text()).toMatch(/restricted/);
    }
  });

  it("refuses a valid code from another domain (accounts are shared across products)", async () => {
    // Created where sign-up is open (another product, say)…
    const open = await signUp("Elsewhere");
    // …it still can't get into a product restricted to acme.com.
    const res = await codeSignIn(open.email);
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/restricted/);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("CSRF protection", () => {
  async function postTeam(headers: Record<string, string>) {
    const user = await signUp("Csrf");
    // Reuse the session cookie but override the browser headers.
    return rawFetch("/api/teams", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookieHeader(),
        ...headers,
      },
      body: JSON.stringify({ name: "Evil team" }),
    });
  }

  it("allows same-origin requests", async () => {
    expect((await postTeam({ Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" })).status).toBe(201);
  });

  it("allows requests without Origin (non-browser clients)", async () => {
    expect((await postTeam({})).status).toBe(201);
  });

  it("blocks a foreign Origin with 403", async () => {
    const res = await postTeam({ Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "forbidden" } });
  });

  it("blocks a same-host Origin on another scheme or port", async () => {
    expect((await postTeam({ Origin: "http://diary.test" })).status).toBe(403);
    expect((await postTeam({ Origin: "https://diary.test:8443" })).status).toBe(403);
  });

  it("blocks Sec-Fetch-Site: cross-site with 403", async () => {
    expect((await postTeam({ "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await postTeam({ Origin: ORIGIN, "Sec-Fetch-Site": "same-site" })).status).toBe(403);
  });

  it("does not block safe methods", async () => {
    const user = await signUp("Reader");
    const res = await rawFetch("/api/me", {
      headers: {
        Origin: "https://evil.example",
        "Sec-Fetch-Site": "cross-site",
        Cookie: user.cookieHeader(),
      },
    });
    expect(res.status).toBe(200);
  });

  it("better-auth rejects a cross-origin sign-in request", async () => {
    const res = await rawFetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
        "CF-Connecting-IP": "10.251.0.1",
      },
      body: JSON.stringify({ email: uniqueEmail(), callbackURL: "/" }),
    });
    expect(res.status).toBe(403);
  });
});
