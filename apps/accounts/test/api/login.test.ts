/**
 * The login page's other endpoints: /api/config, /api/continue, the
 * Turnstile check on the email request, and what that request does with
 * names. Parts moved from apps/sprint-diary/test/api/{turnstile,hardening}.test.ts.
 */
import { env } from "cloudflare:workers";
import type { CentralLoginConfig } from "@workspace/accounts/central";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../../src/worker/app";
import type { Env } from "../../src/worker/env";
import {
  Browser,
  issueSignInCode,
  mailEnv,
  ORIGIN,
  Outbox,
  signedIn,
  TIDEMARK,
  uniqueEmail,
} from "../helpers";

const get = (path: string, testEnv: Env = env, headers: Record<string, string> = {}) =>
  app.fetch(new Request(`${ORIGIN}${path}`, { headers, redirect: "manual" }), testEnv);

describe("GET /api/config", () => {
  it("names the app the destination belongs to, and echoes the validated destination", async () => {
    const returnTo = `${TIDEMARK}/entries/7?tab=notes#top`;
    const res = await get(`/api/config?return_to=${encodeURIComponent(returnTo)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual<CentralLoginConfig>({
      turnstileSiteKey: null,
      google: false,
      passkeys: true,
      app: { id: "tidemark", name: "Tidemark", accent: "#487a5a", accentText: "#356246" },
      returnTo,
    });
  });

  it.each([
    ["none", ""],
    ["another site", "?return_to=https%3A%2F%2Fevil.example%2F"],
    ["a look-alike", "?return_to=https%3A%2F%2Ftidemark.deskdrawer.work.evil.example%2F"],
    ["plain http", "?return_to=http%3A%2F%2Ftidemark.deskdrawer.work%2F"],
    ["a dev origin in production", "?return_to=http%3A%2F%2Flocalhost%3A5174%2F"],
    ["credentials", "?return_to=https%3A%2F%2Fa%3Ab%40tidemark.deskdrawer.work%2F"],
  ])("falls back to the home app for %s", async (_, query) => {
    const config = (await (await get(`/api/config${query}`)).json()) as CentralLoginConfig;
    expect(config.app.id).toBe("home");
    expect(config.app.name).toBe("Desk Drawer");
    expect(config.returnTo).toBe("https://deskdrawer.work/");
  });

  it("accepts the login origin's own pages, but never its API or sign-in pages", async () => {
    const account = (await (
      await get(`/api/config?return_to=${encodeURIComponent(`${ORIGIN}/account?tab=x`)}`)
    ).json()) as CentralLoginConfig;
    expect(account.returnTo).toBe(`${ORIGIN}/account?tab=x`);
    expect(account.app.name).toBe("Desk Drawer");
    for (const path of ["/api/continue?return_to=x", "/login", "/auth/confirm", "/api"]) {
      const config = (await (
        await get(`/api/config?return_to=${encodeURIComponent(`${ORIGIN}${path}`)}`)
      ).json()) as CentralLoginConfig;
      expect({ path, returnTo: config.returnTo }).toEqual({
        path,
        returnTo: "https://deskdrawer.work/",
      });
    }
  });

  it("accepts the apps' localhost origins when the login origin is itself local", async () => {
    const local = { ...env, BETTER_AUTH_URL: "http://localhost:5176" };
    const config = (await (
      await get("/api/config?return_to=http%3A%2F%2Flocalhost%3A5174%2Ftoday", local)
    ).json()) as CentralLoginConfig;
    expect(config.app.id).toBe("tidemark");
    expect(config.returnTo).toBe("http://localhost:5174/today");
  });

  it("publishes the Turnstile site key only when Turnstile is enabled", async () => {
    const on = { ...env, TURNSTILE_SITE_KEY: "0x4AAA-site", TURNSTILE_SECRET_KEY: "0x4AAA-secret" };
    expect(await (await get("/api/config", on)).json()).toMatchObject({
      turnstileSiteKey: "0x4AAA-site",
    });
    const keyOnly = { ...env, TURNSTILE_SITE_KEY: "0x4AAA-site" };
    expect(await (await get("/api/config", keyOnly)).json()).toMatchObject({
      turnstileSiteKey: null,
    });
  });
});

describe("GET /api/continue", () => {
  it("sends a signed-in browser on to the validated destination", async () => {
    const user = await signedIn("Goer");
    const res = await user.fetch(
      `/api/continue?return_to=${encodeURIComponent(`${TIDEMARK}/x?y=1`)}`,
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(`${TIDEMARK}/x?y=1`);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("never leaves the suite: an outside destination goes home", async () => {
    const user = await signedIn("Goer");
    for (const target of ["https://evil.example/", "//evil.example/", "javascript:alert(1)"]) {
      const res = await user.fetch(`/api/continue?return_to=${encodeURIComponent(target)}`);
      expect(res.headers.get("Location")).toBe("https://deskdrawer.work/");
    }
  });

  it("sends a signed-out browser to the login page, keeping the destination", async () => {
    const res = await new Browser().fetch(
      `/api/continue?return_to=${encodeURIComponent(`${TIDEMARK}/entries/7`)}`,
    );
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("Location") ?? "");
    expect(location.origin + location.pathname).toBe(`${ORIGIN}/login`);
    expect(location.searchParams.get("return_to")).toBe(`${TIDEMARK}/entries/7`);
  });
});

describe("Turnstile on the email request", () => {
  const guarded: Env = {
    ...mailEnv,
    TURNSTILE_SITE_KEY: "0x4AAAAAAA-site",
    TURNSTILE_SECRET_KEY: "0x4AAAAAAA-secret",
  };
  let verifyCalls: FormData[] = [];

  beforeEach(() => {
    verifyCalls = [];
    // Resend calls go to an Outbox; siteverify calls are answered here.
    new Outbox().install();
    const resend = vi.mocked(globalThis.fetch).getMockImplementation() as typeof fetch;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith("https://challenges.cloudflare.com/turnstile/v0/siteverify")) {
        const form = init?.body as FormData;
        verifyCalls.push(form);
        const token = form.get("response");
        return Response.json({
          success: token === "good-token" || token === "token-other-site",
          hostname: token === "token-other-site" ? "evil.example" : "accounts.deskdrawer.work",
        });
      }
      return resend(input, init);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const request = (token?: string, body: Record<string, unknown> = {}) =>
    new Browser(guarded).fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: token ? { "X-Turnstile-Token": token } : {},
      body: { email: uniqueEmail("t"), metadata: { returnTo: `${TIDEMARK}/` }, ...body },
    });

  it.each([
    ["sign-in", {}],
    ["sign-up (with a name)", { name: "T" }],
  ])("%s requires a token", async (_, body) => {
    const res = await request(undefined, body);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "captcha_failed" } });
  });

  it("rejects a failed check, and a token minted for another site", async () => {
    expect((await request("bad-token")).status).toBe(403);
    expect((await request("token-other-site")).status).toBe(403);
  });

  it("passes with a valid token, sending the secret and the client IP", async () => {
    expect((await request("good-token")).status).toBe(200);
    const sent = verifyCalls.at(-1);
    expect(sent?.get("secret")).toBe("0x4AAAAAAA-secret");
    expect(sent?.get("remoteip")).toMatch(/^10\.1\./);
  });

  it("answers 503 (not 500, never a pass) when Cloudflare can't be reached", async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new TypeError("network down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request("good-token");
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "captcha_unavailable" } });
  });

  it("doesn't guard checking a code (the code proves the email arrived)", async () => {
    const before = verifyCalls.length;
    const res = await new Browser(guarded).enterCode(uniqueEmail(), "123456");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "INVALID_OTP" } });
    expect(verifyCalls).toHaveLength(before);
  });
});

describe("names", () => {
  it("are trimmed at sign-up, and a blank one becomes one from the address", async () => {
    const padded = await signedIn("  Padded  ");
    expect((await padded.me())?.name).toBe("Padded");
    const address = `grace.hopper-${crypto.randomUUID().slice(0, 4)}@example.com`;
    const blank = await signedIn("   ", address);
    expect((await blank.me())?.name).toMatch(/^Grace Hopper/);
  });

  it("can't be too long at sign-up", async () => {
    const email = uniqueEmail();
    const res = await new Browser().enterCode(email, await issueSignInCode(email), {
      name: "x".repeat(81),
    });
    expect(res.status).toBe(400);
  });

  it("ignore a profile image sent with a code sign-up", async () => {
    const email = uniqueEmail();
    const browser = new Browser();
    const res = await browser.enterCode(email, await issueSignInCode(email), {
      name: "Pic",
      image: "https://example.com/x.png",
    });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("select image from users where email = ?")
      .bind(email)
      .first<{ image: string | null }>();
    expect(row?.image).toBeNull();
  });
});

describe("requesting a sign-in email answers the same for existing and new emails", () => {
  beforeEach(() => {
    new Outbox().install();
  });
  afterEach(() => vi.restoreAllMocks());

  it("rejects a too-long name for both", async () => {
    const existing = await signedIn("Existing");
    for (const address of [existing.email, uniqueEmail()]) {
      const res = await new Browser(mailEnv).requestEmail(address, { name: "z".repeat(81) });
      expect(res.status).toBe(400);
    }
  });

  it("gives the same answer for both", async () => {
    const existing = await signedIn("Existing");
    const answers = [];
    for (const address of [existing.email, uniqueEmail()]) {
      const res = await new Browser(mailEnv).requestEmail(address, { name: "  Padded  " });
      answers.push([res.status, await res.text()]);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]?.[0]).toBe(200);
  });
});
