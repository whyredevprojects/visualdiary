import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { MeDto } from "../../src/shared/api-types";
import { app } from "../../src/worker/app";
import { ORIGIN, rawFetch, signUp, TestClient } from "../helpers";

const PASSWORD = "correct horse battery";
const uniqueEmail = (prefix = "a") => `${prefix}-${crypto.randomUUID().slice(0, 8)}@example.com`;

describe("auth", () => {
  it("signs up without starting a session, then signs in", async () => {
    const client = new TestClient();
    const email = uniqueEmail();
    const res = await client.request("POST", "/api/auth/sign-up/email", {
      name: "Ann",
      email,
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    // autoSignIn is off (so duplicate sign-ups look identical to new ones).
    expect((await client.request("GET", "/api/me")).status).toBe(401);
    await client.json("POST", "/api/auth/sign-in/email", { email, password: PASSWORD });
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.user).toMatchObject({ name: "Ann", email });
    expect(me.teams).toEqual([]);
  });

  it("stores emails lower-cased", async () => {
    const client = new TestClient();
    const email = uniqueEmail("Mixed");
    await client.json("POST", "/api/auth/sign-up/email", {
      name: "Mix",
      email,
      password: PASSWORD,
    });
    await client.json("POST", "/api/auth/sign-in/email", { email, password: PASSWORD });
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.user.email).toBe(email.toLowerCase());
  });

  it("does not reveal that an email is taken, and does not touch the account", async () => {
    const first = await signUp("First");
    const intruder = new TestClient();
    const res = await intruder.request("POST", "/api/auth/sign-up/email", {
      name: "Second",
      email: first.email,
      password: "another password!",
    });
    // Same answer as a brand-new sign-up…
    expect(res.status).toBe(200);
    // …but no session, the intruder's password doesn't work, and the
    // original account is unchanged.
    expect((await intruder.request("GET", "/api/me")).status).toBe(401);
    const login = await intruder.request("POST", "/api/auth/sign-in/email", {
      email: first.email,
      password: "another password!",
    });
    expect(login.status).toBe(401);
    expect((await first.json<MeDto>("GET", "/api/me")).user.name).toBe("First");
  });

  it("rejects a password shorter than 10 characters", async () => {
    const client = new TestClient();
    const res = await client.request("POST", "/api/auth/sign-up/email", {
      name: "Short",
      email: uniqueEmail(),
      password: "123456789",
    });
    expect(res.status).toBe(400);
    expect((await client.request("GET", "/api/me")).status).toBe(401);
  });

  it("signs in with the right password", async () => {
    const user = await signUp("Returning");
    const fresh = new TestClient();
    await fresh.json("POST", "/api/auth/sign-in/email", { email: user.email, password: PASSWORD });
    const me = await fresh.json<MeDto>("GET", "/api/me");
    expect(me.user.email).toBe(user.email);
  });

  it("rejects a wrong password with 401", async () => {
    const user = await signUp("Forgetful");
    const fresh = new TestClient();
    const res = await fresh.request("POST", "/api/auth/sign-in/email", {
      email: user.email,
      password: "wrong password!!",
    });
    expect(res.status).toBe(401);
    expect((await fresh.request("GET", "/api/me")).status).toBe(401);
  });

  it("rejects an unknown email with 401", async () => {
    const res = await new TestClient().request("POST", "/api/auth/sign-in/email", {
      email: uniqueEmail("nobody"),
      password: PASSWORD,
    });
    expect(res.status).toBe(401);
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

  it("rate-limits repeated sign-in attempts from one IP", async () => {
    const client = new TestClient();
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) {
      const res = await client.request("POST", "/api/auth/sign-in/email", {
        email: uniqueEmail("brute"),
        password: PASSWORD,
      });
      statuses.push(res.status);
      await res.text();
    }
    expect(statuses).toContain(429);
  });
});

describe("ALLOWED_EMAIL_DOMAINS", () => {
  // The var is read when the auth instance is built, so drive the app with a
  // separate env object (getAuth caches per env object).
  const restricted = { ...env, ALLOWED_EMAIL_DOMAINS: " acme.com , Acme.IO " };
  let ip = 0;
  const signUpRestricted = (email: string) =>
    app.fetch(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": `10.250.0.${++ip}`,
        },
        body: JSON.stringify({ name: "Restricted", email, password: PASSWORD }),
      }),
      restricted,
    );

  it("accepts an allowed domain (case-insensitive, trimmed list)", async () => {
    expect(
      (await signUpRestricted(uniqueEmail("ok").replace("example.com", "acme.com"))).status,
    ).toBe(200);
    expect(
      (await signUpRestricted(uniqueEmail("ok").replace("example.com", "ACME.io"))).status,
    ).toBe(200);
  });

  it("rejects other domains with a clear 400", async () => {
    const res = await signUpRestricted(uniqueEmail("no").replace("example.com", "evil.com"));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/restricted/);
    expect(
      (await signUpRestricted(uniqueEmail("no").replace("example.com", "sub.acme.com"))).status,
    ).toBe(400);
  });

  it("refuses password sign-in from other domains (accounts are shared across products)", async () => {
    // Created where sign-up is open (another product, say)…
    const open = await signUp("Elsewhere");
    // …it still can't get into a product restricted to acme.com.
    const res = await app.fetch(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": `10.250.1.${++ip}`,
        },
        body: JSON.stringify({ email: open.email, password: "correct horse battery" }),
      }),
      restricted,
    );
    expect(res.status).toBe(400);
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

  it("better-auth rejects a cross-origin sign-up", async () => {
    const res = await rawFetch("/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
        "CF-Connecting-IP": "10.251.0.1",
      },
      body: JSON.stringify({ name: "X", email: uniqueEmail(), password: PASSWORD }),
    });
    expect(res.status).toBe(403);
  });
});

describe("ALLOWED_EMAIL_DOMAINS and magic links", () => {
  const restricted = { ...env, ALLOWED_EMAIL_DOMAINS: "acme.com" };
  it("refuses to email a sign-in link to an outside domain", async () => {
    const res = await app.fetch(
      new Request(`${ORIGIN}/api/auth/sign-in/magic-link`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": "10.254.0.1",
        },
        body: JSON.stringify({ email: uniqueEmail("outsider"), callbackURL: "/" }),
      }),
      restricted,
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/restricted/);
  });
});
