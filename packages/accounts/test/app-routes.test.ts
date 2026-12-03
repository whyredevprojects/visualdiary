// The app-side contract: appAuthRoutes(), requireUser and sameOriginOnly in a
// Hono app shaped like the products', bound to the fake accounts service.
import { env } from "cloudflare:test";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import {
  type AccountsApi,
  type AccountsAppBindings,
  type AccountsAppEnv,
  appAuthRoutes,
  HttpError,
  loginUrl,
  requireUser,
  sameOriginOnly,
  sessionFor,
  withSetCookies,
} from "../src/app";

const ORIGIN = "https://tidemark.deskdrawer.work";
const ACCOUNTS_URL = "https://accounts.deskdrawer.work";

const app = new Hono<AccountsAppEnv>()
  .basePath("/api")
  .route("/auth", appAuthRoutes())
  .use(sameOriginOnly)
  .get("/me", requireUser, (c) => c.json({ user: c.var.user }))
  .post("/things", requireUser, (c) => c.json({ ok: true }, 201))
  .get("/fails", requireUser, () => {
    throw new HttpError(409, "conflict", "Nope");
  });
app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: { code: err.code, message: err.message } }, err.status);
  }
  return c.json({ error: { code: "internal", message: String(err) } }, 500);
});

const fakeEnv: AccountsAppBindings = {
  ACCOUNTS: env.ACCOUNTS,
  APP_ORIGIN: env.APP_ORIGIN,
  ACCOUNTS_URL: env.ACCOUNTS_URL,
};

/** The fake, but claiming to be the real service (as production's binding would). */
const realLike: AccountsApi = {
  kind: async () => "accounts",
  getSession: (cookie) => env.ACCOUNTS.getSession(cookie),
  signOut: (cookie) => env.ACCOUNTS.signOut(cookie),
  updateName: (cookie, name) => env.ACCOUNTS.updateName(cookie, name),
  getUsers: (ids) => env.ACCOUNTS.getUsers(ids),
};
const realEnv: AccountsAppBindings = { ...fakeEnv, ACCOUNTS: realLike };

const broken: AccountsApi = {
  kind: () => Promise.reject(new Error('Worker "accounts" not found')),
  getSession: () => Promise.reject(new Error("Network connection lost.")),
  signOut: () => Promise.reject(new Error("Network connection lost.")),
  updateName: () => Promise.reject(new Error("Network connection lost.")),
  getUsers: () => Promise.reject(new Error("Network connection lost.")),
};

function call(path: string, init: RequestInit = {}, bindings = fakeEnv) {
  return app.request(`${ORIGIN}${path}`, init, bindings);
}

const post = (headers: Record<string, string> = {}, body?: unknown): RequestInit => ({
  method: "POST",
  headers: {
    origin: ORIGIN,
    "sec-fetch-site": "same-origin",
    "content-type": "application/json",
    ...headers,
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

let n = 0;
const signIn = (options?: { name?: string; renew?: boolean }) =>
  env.ACCOUNTS.devSignIn(`app-${++n}-${crypto.randomUUID().slice(0, 8)}@example.com`, options);

describe("requireUser", () => {
  it("answers 401 without a session", async () => {
    const res = await call("/api/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: { code: "unauthorized", message: "Please sign in" },
    });
  });

  it("sets c.var.user from the session", async () => {
    const { cookie, user } = await signIn();
    const res = await call("/api/me", { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("relays a renewed session cookie, on success and on error responses", async () => {
    const { cookie } = await signIn({ renew: true });
    const ok = await call("/api/me", { headers: { cookie } });
    expect(ok.headers.getSetCookie()).toHaveLength(1);
    expect(ok.headers.getSetCookie()[0]?.startsWith(`${cookie};`)).toBe(true);
    const failed = await call("/api/fails", { headers: { cookie } });
    expect(failed.status).toBe(409);
    expect(failed.headers.getSetCookie()).toHaveLength(1);
  });

  it("answers 503, not 401, when the accounts service fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(
      "/api/me",
      { headers: { cookie: "x=1" } },
      { ...fakeEnv, ACCOUNTS: broken },
    );
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "accounts_unavailable",
    );
    // The log names the failure but never carries the cookie.
    expect(JSON.stringify(error.mock.calls)).not.toContain("x=1");
    error.mockRestore();
  });
});

describe("sameOriginOnly", () => {
  it("refuses a sibling app's POST (same-site is not same-origin)", async () => {
    const { cookie } = await signIn();
    const sibling = await call(
      "/api/things",
      post({ cookie, "sec-fetch-site": "same-site", origin: "https://sandglass.deskdrawer.work" }),
    );
    expect(sibling.status).toBe(403);
    const foreignOrigin = await call(
      "/api/things",
      post({ cookie, origin: "https://evil.example" }),
    );
    expect(foreignOrigin.status).toBe(403);
    const own = await call("/api/things", post({ cookie }));
    expect(own.status).toBe(201);
  });
});

describe("GET /api/auth/session", () => {
  it("answers { user: null } when signed out, never cached", async () => {
    const res = await call("/api/auth/session");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ user: null });
  });

  it("answers the user and relays renewal", async () => {
    const { cookie, user } = await signIn({ renew: true });
    const res = await call("/api/auth/session", { headers: { cookie } });
    expect(await res.json()).toEqual({ user });
    expect(res.headers.getSetCookie()).toHaveLength(1);
  });

  it("answers 503 when the service fails", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const res = await call("/api/auth/session", {}, { ...fakeEnv, ACCOUNTS: broken });
    expect(res.status).toBe(503);
  });
});

describe("POST /api/auth/sign-out", () => {
  it("ends the session and relays the expiring cookie", async () => {
    const { cookie } = await signIn();
    const res = await call("/api/auth/sign-out", post({ cookie }));
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual([
      "deskdrawer-fake.session_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax",
    ]);
    expect((await call("/api/me", { headers: { cookie } })).status).toBe(401);
  });

  it("refuses a cross-site request", async () => {
    const { cookie } = await signIn();
    const res = await call(
      "/api/auth/sign-out",
      post({ cookie, "sec-fetch-site": "same-site", origin: "https://poker.deskdrawer.work" }),
    );
    expect(res.status).toBe(403);
    expect((await call("/api/me", { headers: { cookie } })).status).toBe(200);
  });
});

describe("POST /api/auth/update-user", () => {
  it("renames the user", async () => {
    const { cookie, user } = await signIn();
    const res = await call("/api/auth/update-user", post({ cookie }, { name: " Renamed " }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: { ...user, name: "Renamed" } });
  });

  it.each([[{}], [{ name: "" }], [{ name: "x".repeat(81) }], [{ name: 7 }]])(
    "refuses %j with 400",
    async (body) => {
      const { cookie } = await signIn();
      const res = await call("/api/auth/update-user", post({ cookie }, body));
      expect(res.status).toBe(400);
    },
  );

  it("answers 401 without a session", async () => {
    const res = await call("/api/auth/update-user", post({}, { name: "Name" }));
    expect(res.status).toBe(401);
  });

  it("refuses a cross-site request", async () => {
    const { cookie } = await signIn();
    const res = await call(
      "/api/auth/update-user",
      post(
        { cookie, "sec-fetch-site": "cross-site", origin: "https://evil.example" },
        { name: "X" },
      ),
    );
    expect(res.status).toBe(403);
  });
});

describe("GET /api/auth/login", () => {
  it("redirects to the central login page with this app's origin", async () => {
    const res = await call("/api/auth/login?next=%2Fentries%2F7%3Fx%3D1", {}, realEnv);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(`${ACCOUNTS_URL}/login`);
    expect(location.searchParams.get("return_to")).toBe(`${ORIGIN}/entries/7?x=1`);
    expect(location.searchParams.has("mode")).toBe(false);
  });

  it("passes the sign-up mode on", async () => {
    const res = await call("/api/auth/login?next=/&mode=signup", {}, realEnv);
    expect(new URL(res.headers.get("location") ?? "").searchParams.get("mode")).toBe("signup");
  });

  it.each(["//evil.com", "/\\evil.com", "https://evil.com/", "javascript:alert(1)", ""])(
    "sanitises next=%s to /",
    async (next) => {
      const res = await call(`/api/auth/login?next=${encodeURIComponent(next)}`, {}, realEnv);
      const location = new URL(res.headers.get("location") ?? "");
      expect(location.searchParams.get("return_to")).toBe(`${ORIGIN}/`);
    },
  );

  it("takes the origin from APP_ORIGIN, never from the request", async () => {
    const res = await app.request("https://evil.example/api/auth/login?next=/x", {}, realEnv);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.searchParams.get("return_to")).toBe(`${ORIGIN}/x`);
  });

  it("goes to the app's own dev sign-in form when the fake is bound", async () => {
    const res = await call("/api/auth/login?next=/entries/7&mode=signup");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/api/auth/dev-login?next=%2Fentries%2F7&mode=signup");
  });

  it("still redirects to the login origin when the service can't say what it is", async () => {
    const res = await call("/api/auth/login?next=/", {}, { ...fakeEnv, ACCOUNTS: broken });
    expect(res.headers.get("location")?.startsWith(`${ACCOUNTS_URL}/login?`)).toBe(true);
  });
});

describe("GET /api/auth/confirm", () => {
  it("redirects to the central confirm page (the browser keeps the #token)", async () => {
    const res = await call("/api/auth/confirm", {}, realEnv);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${ACCOUNTS_URL}/auth/confirm`);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });
});

describe("/api/auth/dev-login", () => {
  it("doesn't exist unless the fake is bound", async () => {
    expect((await call("/api/auth/dev-login", {}, realEnv)).status).toBe(404);
    const form = new URLSearchParams({ email: "a@example.com", next: "/" });
    const res = await call(
      "/api/auth/dev-login",
      { method: "POST", headers: { origin: ORIGIN }, body: form },
      realEnv,
    );
    expect(res.status).toBe(404);
  });

  it("shows a form that keeps the destination, escaped", async () => {
    const res = await call(`/api/auth/dev-login?next=${encodeURIComponent('/x?a="><b>')}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).toContain('<form method="post">');
    // So browsers send a real Origin despite the app's no-referrer header
    // (checked in Chromium: Origin is "null" without it).
    expect(html).toContain('<meta name="referrer" content="same-origin">');
    expect(html).toContain('value="/x?a=%22%3E%3Cb%3E"');
    expect(html).not.toContain("<b>");
  });

  it("signs in and returns to next", async () => {
    const address = `dev-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const form = new URLSearchParams({ email: address, name: "Dev Person", next: "/entries/7" });
    const res = await call("/api/auth/dev-login", {
      method: "POST",
      headers: { origin: ORIGIN },
      body: form,
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/entries/7");
    const [setCookie] = res.headers.getSetCookie();
    const cookie = setCookie?.split(";")[0] ?? "";
    const me = await call("/api/me", { headers: { cookie } });
    expect(await me.json()).toMatchObject({ user: { email: address, name: "Dev Person" } });
  });

  it("refuses a bad address, an off-site next and a cross-site post", async () => {
    const bad = await call("/api/auth/dev-login", {
      method: "POST",
      headers: { origin: ORIGIN },
      body: new URLSearchParams({ email: "nope", next: "/" }),
    });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("Enter an email address.");

    const offsite = await call("/api/auth/dev-login", {
      method: "POST",
      headers: { origin: ORIGIN },
      body: new URLSearchParams({ email: "x@example.com", next: "//evil.com" }),
    });
    expect(offsite.headers.get("location")).toBe("/");

    const crossSite = await call("/api/auth/dev-login", {
      method: "POST",
      headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      body: new URLSearchParams({ email: "x@example.com", next: "/" }),
    });
    expect(crossSite.status).toBe(403);
  });
});

describe("helpers", () => {
  it("loginUrl builds the central login URL", () => {
    expect(loginUrl({ APP_ORIGIN: `${ORIGIN}/`, ACCOUNTS_URL }, "/a b")).toBe(
      `${ACCOUNTS_URL}/login?return_to=${encodeURIComponent(`${ORIGIN}/a%20b`)}`,
    );
    expect(
      loginUrl({ APP_ORIGIN: "http://localhost:5174", ACCOUNTS_URL: "http://localhost:5176" }),
    ).toBe(`http://localhost:5176/login?return_to=${encodeURIComponent("http://localhost:5174/")}`);
  });

  it("sessionFor reads the Cookie header from a Request or Headers", async () => {
    const { cookie, user } = await signIn();
    const fromRequest = await sessionFor(
      env.ACCOUNTS,
      new Request(ORIGIN, { headers: { cookie } }),
    );
    expect(fromRequest?.user).toEqual(user);
    expect((await sessionFor(env.ACCOUNTS, new Headers({ cookie })))?.user).toEqual(user);
    expect(await sessionFor(env.ACCOUNTS, new Headers())).toBeNull();
  });

  it("withSetCookies copies a response whose headers are immutable", async () => {
    const immutable = Response.redirect("https://example.com/", 302);
    const out = withSetCookies(immutable, ["a=1", "b=2"]);
    expect(out.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(out.status).toBe(302);
  });
});
