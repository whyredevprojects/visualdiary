/**
 * Sign in with Google (central-login plan, M6) against the real Worker in
 * workerd. Google's consent page, token endpoint and userinfo endpoint are
 * a fake (e2e/fake-google-core.ts): the Worker's own `fetch` calls to
 * oauth2.googleapis.com and openidconnect.googleapis.com are answered by
 * it, and the tests play the browser's part on accounts.google.com.
 */
import { env } from "cloudflare:workers";
import type { CentralLoginConfig, GoogleStatus } from "@workspace/accounts/central";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeGoogle, type GoogleIdentity } from "../../e2e/fake-google-core";
import type { Env } from "../../src/worker/env";
import {
  Browser,
  issueSignInCode,
  ORIGIN,
  RESEND_TEST_KEY,
  SESSION_COOKIE,
  type SentEmail,
  signedIn,
  TIDEMARK,
  uniqueEmail,
} from "../helpers";

const CLIENT = { id: "test-client.apps.googleusercontent.com", secret: "test-google-secret" };
const REDIRECT_URI = `${ORIGIN}/api/auth/callback/google`;
const DESTINATION = `${TIDEMARK}/entries/7?tab=notes`;

/** The production config with Google switched on (and email through Resend). */
const googleEnv: Env = {
  ...env,
  GOOGLE_CLIENT_ID: CLIENT.id,
  GOOGLE_CLIENT_SECRET: CLIENT.secret,
  RESEND_API_KEY: RESEND_TEST_KEY,
  EMAIL_FROM_ADDRESS: "noreply@mail.deskdrawer.work",
};
const restrictedEnv: Env = { ...googleEnv, ALLOWED_EMAIL_DOMAINS: "example.com" };

const GOOGLE_HOSTS = new Set(["oauth2.googleapis.com", "openidconnect.googleapis.com"]);

/** The fake Google, plus Resend (to see the emails); everything else is refused. */
let google: FakeGoogle;
let sent: SentEmail[];
/** Requests the Worker made to Google's servers. */
let googleCalls: string[];

beforeEach(() => {
  google = new FakeGoogle(CLIENT);
  sent = [];
  googleCalls = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (GOOGLE_HOSTS.has(url.hostname)) {
      googleCalls.push(`${request.method} ${url.origin}${url.pathname}`);
      return (await google.handle(request)) ?? new Response("Not found", { status: 404 });
    }
    if (url.href === "https://api.resend.com/emails") {
      sent.push(JSON.parse(await request.text()) as SentEmail);
      return Response.json({ id: `email_${sent.length}` });
    }
    return realFetch(input, init);
  });
});
afterEach(() => vi.restoreAllMocks());

const identity = (over: Partial<GoogleIdentity> = {}): GoogleIdentity => ({
  sub: `sub-${crypto.randomUUID()}`,
  email: uniqueEmail("g"),
  email_verified: true,
  name: "Grace Hopper",
  ...over,
});

/** The login page's "Sign in with Google": the URL to send the browser to. */
async function start(browser: Browser, returnTo: string | null = DESTINATION, extra = {}) {
  const res = await browser.fetch("/api/auth/sign-in/social", {
    method: "POST",
    body: { provider: "google", ...(returnTo ? { returnTo } : {}), ...extra },
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return new URL(((await res.json()) as { url: string }).url);
}

/** Google's consent page: where Google sends the browser back to. */
async function consent(authorization: URL, who: GoogleIdentity | "deny"): Promise<string> {
  google.next = who;
  const res = await google.handle(new Request(authorization));
  expect(res?.status, await res?.clone().text()).toBe(302);
  return res?.headers.get("Location") ?? "";
}

/** The whole round trip; answers the callback's redirect target (relative). */
async function signInWithGoogle(
  browser: Browser,
  who: GoogleIdentity | "deny",
  returnTo: string | null = DESTINATION,
): Promise<{ status: number; location: string }> {
  const back = await consent(await start(browser, returnTo), who);
  const res = await browser.fetch(back);
  return { status: res.status, location: res.headers.get("Location") ?? "" };
}

const handoff = (returnTo: string) =>
  `/continue?return_to=${encodeURIComponent(returnTo)}&after=google`;
const loginError = (code: string, returnTo: string | null = DESTINATION) =>
  `/login?${returnTo ? `return_to=${encodeURIComponent(returnTo)}&` : ""}error=${code}`;

async function googleRows(userId: string) {
  const { results } = await env.DB.prepare(
    "select account_id, email, access_token, refresh_token, id_token, access_token_expires_at from accounts where user_id = ? and provider_id = 'google'",
  )
    .bind(userId)
    .all<Record<string, unknown>>();
  return results;
}

const userByEmail = (email: string) =>
  env.DB.prepare("select id, name, email_verified from users where email = ?")
    .bind(email)
    .first<{ id: string; name: string; email_verified: number }>();

const settle = () => new Promise((r) => setTimeout(r, 50));

describe("when Google isn't configured", () => {
  it("says google: false and every Google route is 404", async () => {
    for (const unconfigured of [
      env,
      { ...env, GOOGLE_CLIENT_ID: CLIENT.id },
      { ...env, GOOGLE_CLIENT_SECRET: CLIENT.secret },
      { ...env, GOOGLE_CLIENT_ID: " ", GOOGLE_CLIENT_SECRET: CLIENT.secret },
    ] as Env[]) {
      const browser = new Browser(unconfigured);
      const config = (await (await browser.fetch("/api/config")).json()) as CentralLoginConfig;
      expect(config.google).toBe(false);
      const requests: [string, string][] = [
        ["POST", "/api/auth/sign-in/social"],
        ["GET", "/api/auth/callback/google?code=x&state=y"],
        ["POST", "/api/auth/callback/google"],
        ["GET", "/api/auth/google"],
        ["POST", "/api/auth/google/link"],
        ["POST", "/api/auth/google/unlink"],
        // better-auth's own endpoints are never reachable.
        ["POST", "/api/auth/link-social"],
        ["GET", "/api/auth/list-accounts"],
      ];
      for (const [method, path] of requests) {
        const res = await browser.fetch(path, {
          method,
          ...(method === "POST" ? { body: { provider: "google" } } : {}),
        });
        expect(res.status, `${method} ${path}`).toBe(404);
      }
    }
    expect(googleCalls).toEqual([]);
  });
});

describe("Sign in with Google", () => {
  it("says google: true on /api/config", async () => {
    const res = await new Browser(googleEnv).fetch("/api/config");
    expect(((await res.json()) as CentralLoginConfig).google).toBe(true);
  });

  it("sends the browser to Google with one redirect URI, PKCE, state and openid email profile", async () => {
    const browser = new Browser(googleEnv);
    const url = await start(browser);
    expect(`${url.origin}${url.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const q = url.searchParams;
    expect(q.get("client_id")).toBe(CLIENT.id);
    expect(q.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(q.get("response_type")).toBe("code");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(q.get("state")).toMatch(/^[\w-]{20,}$/);
    expect(new Set(q.get("scope")?.split(" "))).toEqual(new Set(["openid", "email", "profile"]));
    expect(q.get("prompt")).toBe("select_account");
    // Nothing about the destination goes to Google.
    expect(url.href).not.toContain("tidemark");
    // The state cookie is the login origin's, for the whole suite like the session.
    expect([...browser.cookies.keys()]).toContain("__Secure-deskdrawer.state");
  });

  it("creates a new account with Google's name and lands on the handoff", async () => {
    const browser = new Browser(googleEnv);
    const who = identity({ email: uniqueEmail("New") });
    const result = await signInWithGoogle(browser, who);
    expect(result).toEqual({ status: 302, location: handoff(DESTINATION) });
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(true);
    const me = await browser.me();
    expect(me).toMatchObject({ email: who.email.toLowerCase(), name: "Grace Hopper" });

    const user = await userByEmail(who.email.toLowerCase());
    expect(user?.email_verified).toBe(1);
    // The account row keeps Google's subject and address, and no tokens.
    expect(await googleRows(user?.id ?? "")).toEqual([
      {
        account_id: who.sub,
        email: who.email.toLowerCase(),
        access_token: null,
        refresh_token: null,
        id_token: null,
        access_token_expires_at: null,
      },
    ]);
    expect(googleCalls).toEqual([
      "POST https://oauth2.googleapis.com/token",
      "GET https://openidconnect.googleapis.com/v1/userinfo",
    ]);
    // A new account isn't told "Google was added".
    await settle();
    expect(sent).toEqual([]);
  });

  it("names a nameless Google account from its address, and cuts long names", async () => {
    const nameless = identity({ email: `jane.doe-${Math.floor(Math.random() * 1e9)}@example.com` });
    delete nameless.name;
    await signInWithGoogle(new Browser(googleEnv), nameless);
    expect((await userByEmail(nameless.email))?.name).toBe("Jane Doe");

    const long = identity({ name: "A".repeat(200) });
    await signInWithGoogle(new Browser(googleEnv), long);
    expect((await userByEmail(long.email))?.name).toBe("A".repeat(80));
  });

  it("signs a returning Google user back in to the same account", async () => {
    const who = identity();
    await signInWithGoogle(new Browser(googleEnv), who);
    const first = await userByEmail(who.email);
    const again = new Browser(googleEnv);
    expect((await signInWithGoogle(again, who)).location).toBe(handoff(DESTINATION));
    expect((await again.me())?.id).toBe(first?.id);
    expect(await googleRows(first?.id ?? "")).toHaveLength(1);
  });

  it("links to an existing account when Google has verified the same address", async () => {
    const existing = await signedIn("Ada Lovelace", uniqueEmail("ada"), googleEnv);
    const before = await existing.me();
    const browser = new Browser(googleEnv);
    const result = await signInWithGoogle(
      browser,
      identity({ email: existing.email.toUpperCase(), name: "Someone Else" }),
    );
    expect(result.location).toBe(handoff(DESTINATION));
    const me = await browser.me();
    expect(me?.id).toBe(before?.id);
    // The account keeps its own name.
    expect(me?.name).toBe("Ada Lovelace");
    expect(await googleRows(before?.id ?? "")).toHaveLength(1);
    // The owner hears about the new way in.
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toEqual([existing.email]);
    expect(sent[0]?.subject).toBe("Google sign-in was added to your Desk Drawer account");
    expect(sent[0]?.text).toContain(`${ORIGIN}/account`);
  });

  it("refuses an unverified Google address the same way, whether or not it has an account", async () => {
    const existing = await signedIn(undefined, uniqueEmail("v"), googleEnv);
    const user = await existing.me();
    const onExisting = new Browser(googleEnv);
    const withAccount = await signInWithGoogle(
      onExisting,
      identity({ email: existing.email, email_verified: false }),
    );
    const fresh = identity({ email_verified: false });
    const onNew = new Browser(googleEnv);
    const withoutAccount = await signInWithGoogle(onNew, fresh);

    expect(withAccount).toEqual({ status: 302, location: loginError("email_not_verified") });
    expect(withoutAccount).toEqual(withAccount);
    for (const browser of [onExisting, onNew]) {
      expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
      expect(await browser.me()).toBeNull();
    }
    expect(await googleRows(user?.id ?? "")).toEqual([]);
    expect(await userByEmail(fresh.email)).toBeNull();
  });

  it("applies ALLOWED_EMAIL_DOMAINS to Google addresses", async () => {
    const outside = new Browser(restrictedEnv);
    const result = await signInWithGoogle(outside, identity({ email: "grace@gmail.com" }));
    expect(result.location).toBe(loginError("domain_restricted"));
    expect(await outside.me()).toBeNull();
    expect(await userByEmail("grace@gmail.com")).toBeNull();

    const inside = new Browser(restrictedEnv);
    const who = identity({ email: uniqueEmail("in") });
    expect((await signInWithGoogle(inside, who)).location).toBe(handoff(DESTINATION));
    expect((await inside.me())?.email).toBe(who.email);
  });

  it("refuses a linked Google account once its address leaves the allowed domains", async () => {
    // Linked while sign-up was open...
    const who = identity({ email: `moved-${crypto.randomUUID().slice(0, 6)}@gmail.com` });
    await signInWithGoogle(new Browser(googleEnv), who);
    // ...then the suite is restricted.
    const browser = new Browser(restrictedEnv);
    expect((await signInWithGoogle(browser, who)).location).toBe(loginError("domain_restricted"));
    expect(await browser.me()).toBeNull();
  });
});

describe("the destination survives the round trip", () => {
  it("is kept server-side and validated again on the way back", async () => {
    const browser = new Browser(googleEnv);
    const authorization = await start(browser, DESTINATION);
    // The state row holds our own relative paths, never an outside URL.
    const state = authorization.searchParams.get("state") ?? "";
    const row = await env.DB.prepare(
      "select value from verifications where identifier like ? order by created_at desc limit 1",
    )
      .bind(`%${state}%`)
      .first<{ value: string }>();
    expect(JSON.parse(row?.value ?? "{}")).toMatchObject({
      callbackURL: handoff(DESTINATION),
      errorURL: `/login?return_to=${encodeURIComponent(DESTINATION)}`,
    });
    const res = await browser.fetch(await consent(authorization, identity()));
    expect(res.headers.get("Location")).toBe(handoff(DESTINATION));
  });

  it.each([
    ["another site", "https://evil.example/steal"],
    ["a look-alike", "https://tidemark.deskdrawer.work.evil.example/"],
    ["plain http", "http://tidemark.deskdrawer.work/"],
    ["the login origin's API", `${ORIGIN}/api/continue?return_to=https://evil.example/`],
    ["nothing", null],
  ])("replaces %s with the home app", async (_, returnTo) => {
    const result = await signInWithGoogle(new Browser(googleEnv), identity(), returnTo);
    expect(result.location).toBe(handoff("https://deskdrawer.work/"));
  });

  it("ignores callback URLs sent by the page", async () => {
    const browser = new Browser(googleEnv);
    const authorization = await start(browser, DESTINATION, {
      callbackURL: "https://evil.example/",
      errorCallbackURL: "https://evil.example/error",
      newUserCallbackURL: "https://evil.example/new",
    });
    const res = await browser.fetch(await consent(authorization, identity()));
    expect(res.headers.get("Location")).toBe(handoff(DESTINATION));
  });

  it("re-validates a tampered state row instead of trusting it", async () => {
    for (const [callbackURL, expected] of [
      [handoff("https://evil.example/"), handoff("https://deskdrawer.work/")],
      ["https://evil.example/", loginError("google_failed", null)],
      ["/api/continue?return_to=https://evil.example/", loginError("google_failed", null)],
    ] as const) {
      const browser = new Browser(googleEnv);
      const authorization = await start(browser);
      const state = authorization.searchParams.get("state") ?? "";
      const row = await env.DB.prepare(
        "select id, value from verifications where identifier like ?",
      )
        .bind(`%${state}%`)
        .first<{ id: string; value: string }>();
      const value = { ...JSON.parse(row?.value ?? "{}"), callbackURL };
      await env.DB.prepare("update verifications set value = ? where id = ?")
        .bind(JSON.stringify(value), row?.id)
        .run();
      const res = await browser.fetch(await consent(authorization, identity()));
      expect(res.headers.get("Location"), callbackURL).toBe(expected);
    }
  });

  it("only answers the login origin's own pages", async () => {
    const res = await new Browser(googleEnv).fetch("/api/auth/sign-in/social", {
      method: "POST",
      body: { provider: "google", returnTo: DESTINATION },
      headers: { Origin: TIDEMARK, "Sec-Fetch-Site": "same-site" },
    });
    expect(res.status).toBe(403);
  });

  it("only knows Google", async () => {
    const res = await new Browser(googleEnv).fetch("/api/auth/sign-in/social", {
      method: "POST",
      body: { provider: "github", returnTo: DESTINATION },
    });
    expect(res.status).toBe(404);
  });
});

describe("errors land on the login page with a clear code", () => {
  it("cancelled on Google's page: access_denied, and nothing of Google's text", async () => {
    const browser = new Browser(googleEnv);
    const back = new URL(await consent(await start(browser), "deny"));
    back.searchParams.set("error_description", "<script>alert(1)</script>");
    const res = await browser.fetch(back.toString());
    expect(res.headers.get("Location")).toBe(loginError("access_denied"));
    expect(await browser.me()).toBeNull();
  });

  it("a state that isn't this browser's: google_expired", async () => {
    const starter = new Browser(googleEnv);
    const back = await consent(await start(starter), identity());
    // Another browser (no state cookie) presents the callback. The state row
    // still names the (validated) destination, so it's kept.
    const other = new Browser(googleEnv);
    const res = await other.fetch(back);
    expect(res.headers.get("Location")).toBe(loginError("google_expired"));
    expect(await other.me()).toBeNull();
  });

  it("an unknown or missing state: google_expired", async () => {
    const browser = new Browser(googleEnv);
    await start(browser);
    for (const query of ["?code=4/abc&state=not-a-state", "?code=4/abc"]) {
      const res = await browser.fetch(`/api/auth/callback/google${query}`);
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe(loginError("google_expired", null));
    }
    expect(googleCalls).toEqual([]);
  });

  it("a replayed callback: google_expired, and the code isn't exchanged again", async () => {
    const browser = new Browser(googleEnv);
    const back = await consent(await start(browser), identity());
    expect((await browser.fetch(back)).headers.get("Location")).toBe(handoff(DESTINATION));
    const replay = new Browser(googleEnv);
    replay.cookies = new Map(browser.cookies);
    replay.cookies.delete(SESSION_COOKIE);
    expect((await replay.fetch(back)).headers.get("Location")).toBe(
      loginError("google_expired", null),
    );
    expect(googleCalls.filter((c) => c.includes("/token"))).toHaveLength(1);
  });

  it("Google's token endpoint failing: google_failed", async () => {
    const browser = new Browser(googleEnv);
    const back = await consent(await start(browser), identity());
    google.failToken = true;
    const res = await browser.fetch(back);
    expect(res.headers.get("Location")).toBe(loginError("google_failed"));
    expect(await browser.me()).toBeNull();
  });

  it("a wrong code verifier (PKCE): google_failed", async () => {
    const browser = new Browser(googleEnv);
    const authorization = await start(browser);
    // Google saw a different challenge than the one this flow holds.
    authorization.searchParams.set("code_challenge", "A".repeat(43));
    const res = await browser.fetch(await consent(authorization, identity()));
    expect(res.headers.get("Location")).toBe(loginError("google_failed"));
  });

  it("keeps the callback's code out of any Referer", async () => {
    const browser = new Browser(googleEnv);
    const res = await browser.fetch(await consent(await start(browser), identity()));
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("the account page's Google row", () => {
  async function status(browser: Browser): Promise<GoogleStatus> {
    const res = await browser.fetch("/api/auth/google");
    expect(res.status).toBe(200);
    return (await res.json()) as GoogleStatus;
  }

  async function connect(browser: Browser, who: GoogleIdentity): Promise<string> {
    const res = await browser.fetch("/api/auth/google/link", { method: "POST", body: {} });
    expect(res.status, await res.clone().text()).toBe(200);
    const url = new URL(((await res.json()) as { url: string }).url);
    expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT_URI);
    const back = await browser.fetch(await consent(url, who));
    return back.headers.get("Location") ?? "";
  }

  it("needs a signed-in user", async () => {
    const browser = new Browser(googleEnv);
    expect((await browser.fetch("/api/auth/google")).status).toBe(401);
    const link = await browser.fetch("/api/auth/google/link", { method: "POST", body: {} });
    expect(link.status).toBe(401);
  });

  it("connects a Google account (any verified address), lists it with its email, and disconnects", async () => {
    const browser = await signedIn("Ada", uniqueEmail("acct"), googleEnv);
    expect(await status(browser)).toEqual({ account: null, fresh: true });
    const gmail = `ada-${crypto.randomUUID().slice(0, 6)}@gmail.com`;
    const googleAccount = identity({ email: gmail });
    expect(await connect(browser, googleAccount)).toBe("/account?google=connected");

    const linked = await status(browser);
    expect(linked.account?.email).toBe(gmail);
    expect(linked.account?.connectedAt).toBeGreaterThan(Date.now() - 60_000);
    await settle();
    expect(sent.map((m) => [m.to[0], m.subject])).toEqual([
      [browser.email, "Google sign-in was added to your Desk Drawer account"],
    ]);
    expect(sent[0]?.text).toContain(gmail);

    // That Google account now signs in to this account.
    const elsewhere = new Browser(googleEnv);
    await signInWithGoogle(elsewhere, googleAccount);
    expect((await elsewhere.me())?.email).toBe(browser.email);

    // A second connect is refused while one is linked.
    const again = await browser.fetch("/api/auth/google/link", { method: "POST", body: {} });
    expect(again.status).toBe(409);

    const removed = await browser.fetch("/api/auth/google/unlink", { method: "POST", body: {} });
    expect(removed.status).toBe(200);
    expect((await status(browser)).account).toBeNull();
    // Email sign-in still works.
    expect(await browser.me()).toMatchObject({ email: browser.email });
    const twice = await browser.fetch("/api/auth/google/unlink", { method: "POST", body: {} });
    expect(twice.status).toBe(404);
  });

  it("needs a session less than a day old to connect", async () => {
    const browser = await signedIn(undefined, uniqueEmail("old"), googleEnv);
    const token = decodeURIComponent(browser.cookies.get(SESSION_COOKIE) ?? "").split(".")[0];
    await env.DB.prepare("update sessions set created_at = ? where token = ?")
      .bind(Date.now() - 25 * 60 * 60 * 1000, token)
      .run();
    expect((await status(browser)).fresh).toBe(false);
    const res = await browser.fetch("/api/auth/google/link", { method: "POST", body: {} });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "SESSION_NOT_FRESH" } });
    expect(googleCalls).toEqual([]);

    // Confirming by email code starts a fresh session; then it works.
    const code = await issueSignInCode(browser.email, googleEnv);
    expect((await browser.enterCode(browser.email, code)).status).toBe(200);
    expect((await status(browser)).fresh).toBe(true);
    expect(await connect(browser, identity())).toBe("/account?google=connected");
  });

  it("refuses a Google account that already signs in to someone else", async () => {
    const who = identity();
    await signInWithGoogle(new Browser(googleEnv), who);
    const browser = await signedIn(undefined, uniqueEmail("other"), googleEnv);
    expect(await connect(browser, who)).toBe("/account?google_error=google_in_use");
    expect((await status(browser)).account).toBeNull();
  });

  it("refuses an unverified Google address", async () => {
    const browser = await signedIn(undefined, uniqueEmail("unv"), googleEnv);
    expect(await connect(browser, identity({ email_verified: false }))).toBe(
      "/account?google_error=email_not_verified",
    );
    expect((await status(browser)).account).toBeNull();
  });

  it("is same-origin only", async () => {
    const browser = await signedIn(undefined, uniqueEmail("so"), googleEnv);
    for (const path of ["/api/auth/google/link", "/api/auth/google/unlink"]) {
      const res = await browser.fetch(path, {
        method: "POST",
        body: {},
        headers: { Origin: TIDEMARK, "Sec-Fetch-Site": "same-site" },
      });
      expect(res.status, path).toBe(403);
    }
  });
});
