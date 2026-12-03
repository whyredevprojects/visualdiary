/**
 * Passkeys on the login origin: full registration and sign-in ceremonies
 * against the real passkey plugin in workerd, driven by a software
 * authenticator (../authenticator.ts), plus the checks around them
 * (docs/accounts/passkeys-research.md, sections 4 and 5).
 */
import { env } from "cloudflare:workers";
import type { PasskeyList, PasskeyView } from "@workspace/accounts/central";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth } from "../../src/worker/auth";
import type { Env } from "../../src/worker/env";
import { SoftAuthenticator } from "../authenticator";
import {
  Browser,
  mailEnv,
  ORIGIN,
  Outbox,
  SESSION_COOKIE,
  signedIn,
  uniqueEmail,
} from "../helpers";

const RP_ID = "deskdrawer.work";

interface RegisterOptions {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string };
  attestation: string;
  authenticatorSelection: { residentKey: string; userVerification: string };
  excludeCredentials: { id: string }[];
}

interface AuthenticateOptions {
  challenge: string;
  rpId: string;
  userVerification: string;
  allowCredentials?: { id: string }[];
}

async function registerOptions(browser: Browser): Promise<RegisterOptions> {
  const res = await browser.fetch("/api/auth/passkey/generate-register-options");
  expect(res.status).toBe(200);
  return (await res.json()) as RegisterOptions;
}

/** Adds a passkey to a signed-in browser's account; returns the authenticator. */
async function register(
  browser: Browser,
  authenticator = new SoftAuthenticator(),
): Promise<{ authenticator: SoftAuthenticator; passkey: PasskeyView }> {
  const options = await registerOptions(browser);
  const res = await browser.fetch("/api/auth/passkey/verify-registration", {
    method: "POST",
    body: { response: await authenticator.create(options) },
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return { authenticator, passkey: ((await res.json()) as { passkey: PasskeyView }).passkey };
}

async function authenticateOptions(browser: Browser): Promise<AuthenticateOptions> {
  const res = await browser.fetch("/api/auth/passkey/generate-authenticate-options");
  expect(res.status).toBe(200);
  return (await res.json()) as AuthenticateOptions;
}

async function signInWith(
  browser: Browser,
  authenticator: SoftAuthenticator,
  ceremony: Parameters<SoftAuthenticator["get"]>[1] = {},
): Promise<Response> {
  const options = await authenticateOptions(browser);
  return browser.fetch("/api/auth/passkey/sign-in", {
    method: "POST",
    body: { response: await authenticator.get(options, ceremony) },
  });
}

async function list(browser: Browser): Promise<PasskeyList> {
  const res = await browser.fetch("/api/auth/passkey/list");
  expect(res.status).toBe(200);
  return (await res.json()) as PasskeyList;
}

describe("passkey configuration", () => {
  it("binds passkeys to deskdrawer.work in the production config", () => {
    expect(env.PASSKEY_RP_ID).toBe(RP_ID);
  });

  it("is announced on /api/config", async () => {
    const res = await new Browser().fetch("/api/config");
    expect(((await res.json()) as { passkeys: boolean }).passkeys).toBe(true);
  });

  it("refuses to start with an RP ID that doesn't cover the login origin", async () => {
    const res = await new Browser({ ...env, PASSKEY_RP_ID: "example.com" }).fetch(
      "/api/auth/session",
    );
    expect(res.status).toBe(500);
  });
});

describe("registration", () => {
  const outbox = new Outbox();
  beforeEach(() => outbox.install());
  afterEach(() => vi.restoreAllMocks());

  it("asks for a discoverable, user-verified credential on deskdrawer.work", async () => {
    const browser = await signedIn();
    const options = await registerOptions(browser);
    expect(options.rp).toEqual({ id: RP_ID, name: "Desk Drawer" });
    expect(options.attestation).toBe("none");
    expect(options.authenticatorSelection).toMatchObject({
      residentKey: "required",
      userVerification: "required",
    });
    expect(options.user.name).toBe(browser.email);
    expect(options.excludeCredentials).toEqual([]);
  });

  it("adds a passkey, names it, keeps its user handle and emails the account", async () => {
    const browser = await signedIn(undefined, uniqueEmail("reg"), mailEnv);
    const { authenticator, passkey } = await register(browser);
    expect(passkey).toMatchObject({
      credentialId: authenticator.id,
      userHandle: authenticator.userHandle,
      synced: true,
      lastUsedAt: null,
    });
    // No name from the client: a guess from the User-Agent (none here).
    expect(passkey.name).toBe("Passkey");

    const mail = await outbox.next();
    expect(mail.to).toEqual([browser.email]);
    expect(mail.from).toBe('"Desk Drawer" <noreply@mail.deskdrawer.work>');
    expect(mail.subject).toBe("A passkey was added to your Desk Drawer account");
    expect(mail.text).toContain(`${ORIGIN}/account`);

    const listed = await list(browser);
    expect(listed.passkeys).toEqual([passkey]);
    expect(listed).toMatchObject({ fresh: true, rpId: RP_ID });
    // The next registration excludes it.
    expect((await registerOptions(browser)).excludeCredentials.map((c) => c.id)).toEqual([
      authenticator.id,
    ]);
  });

  it("names a passkey after the authenticator, else the browser", async () => {
    const gpm = Uint8Array.from("ea9b8d664d011d213ce4b6b48cb575d4".match(/../g) ?? [], (h) =>
      Number.parseInt(h, 16),
    );
    const browser = await signedIn();
    const fromAaguid = await register(
      browser,
      new SoftAuthenticator({ origin: ORIGIN, aaguid: gpm }),
    );
    expect(fromAaguid.passkey.name).toBe("Google Password Manager");
    browser.fetch = (
      (fetch) =>
      (path, init = {}) =>
        fetch(path, {
          ...init,
          headers: {
            ...init.headers,
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
          },
        })
    )(browser.fetch.bind(browser));
    expect((await register(browser)).passkey.name).toBe("Chrome on macOS");
  });

  it("needs a signed-in user", async () => {
    const res = await new Browser().fetch("/api/auth/passkey/generate-register-options");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
  });

  it("needs a fresh session: older than a day answers 403 SESSION_NOT_FRESH", async () => {
    const browser = await signedIn();
    const token = decodeURIComponent(browser.cookies.get(SESSION_COOKIE) ?? "").split(".")[0];
    await env.DB.prepare("update sessions set created_at = ? where token = ?")
      .bind(Date.now() - 25 * 60 * 60 * 1000, token)
      .run();
    const res = await browser.fetch("/api/auth/passkey/generate-register-options");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "SESSION_NOT_FRESH" } });
    expect((await list(browser)).fresh).toBe(false);
  });

  it("refuses a credential made without user verification, or on another origin", async () => {
    const browser = await signedIn();
    for (const ceremony of [
      { userVerified: false },
      { origin: "https://tidemark.deskdrawer.work" },
      { rpId: "tidemark.deskdrawer.work" },
    ]) {
      const options = await registerOptions(browser);
      const res = await browser.fetch("/api/auth/passkey/verify-registration", {
        method: "POST",
        body: { response: await new SoftAuthenticator().create(options, ceremony) },
      });
      expect({ ceremony, status: res.status }).toEqual({ ceremony, status: 400 });
    }
    expect((await list(browser)).passkeys).toEqual([]);
  });

  it("is same-origin only", async () => {
    const browser = await signedIn();
    const options = await registerOptions(browser);
    const res = await browser.fetch("/api/auth/passkey/verify-registration", {
      method: "POST",
      headers: { Origin: "https://tidemark.deskdrawer.work" },
      body: { response: await new SoftAuthenticator().create(options) },
    });
    expect(res.status).toBe(403);
  });
});

describe("sign-in", () => {
  it("signs in with no address, sets the cookie and never returns the token", async () => {
    const owner = await signedIn();
    const { authenticator, passkey } = await register(owner);

    const browser = new Browser();
    const options = await authenticateOptions(browser);
    expect(options.rpId).toBe(RP_ID);
    expect(options.userVerification).toBe("required");
    // Signed out, nothing is looked up: the browser offers what it has.
    expect(options.allowCredentials ?? []).toEqual([]);

    const res = await browser.fetch("/api/auth/passkey/sign-in", {
      method: "POST",
      body: { response: await authenticator.get(options) },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ email: owner.email });
    const [token] = (browser.cookies.get(SESSION_COOKIE) ?? "").split(".");
    expect(token).toBeTruthy();
    expect(text).not.toContain(token);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    expect(cookie).toMatch(/Domain=deskdrawer\.work/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(await browser.me()).toMatchObject({ email: owner.email });

    const [row] = (await list(browser)).passkeys;
    expect(row?.id).toBe(passkey.id);
    expect(row?.lastUsedAt).toBeGreaterThan(Date.now() - 60_000);
  });

  it("goes on to the app through /api/continue like any other sign-in", async () => {
    const { authenticator } = await register(await signedIn());
    const browser = new Browser();
    expect((await signInWith(browser, authenticator)).status).toBe(200);
    const target = "https://tidemark.deskdrawer.work/entries/7";
    const res = await browser.fetch(`/api/continue?return_to=${encodeURIComponent(target)}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(target);
  });

  it("uses each challenge once", async () => {
    const { authenticator } = await register(await signedIn());
    const browser = new Browser();
    const options = await authenticateOptions(browser);
    const response = await authenticator.get(options);
    const sign = () =>
      browser.fetch("/api/auth/passkey/sign-in", { method: "POST", body: { response } });
    expect((await sign()).status).toBe(200);
    const replay = await sign();
    expect(replay.status).toBe(400);
    expect(await replay.json()).toMatchObject({ error: { code: "CHALLENGE_NOT_FOUND" } });
  });

  it.each([
    ["without user verification", { userVerified: false }],
    ["made on a sibling origin", { origin: "https://tidemark.deskdrawer.work" }],
    ["for another RP ID", { rpId: "accounts.deskdrawer.work" }],
  ])("refuses an assertion %s, without a cookie", async (_, ceremony) => {
    const { authenticator } = await register(await signedIn());
    const browser = new Browser();
    const res = await signInWith(browser, authenticator, ceremony);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "AUTHENTICATION_FAILED" } });
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("says PASSKEY_NOT_FOUND for a credential the server doesn't know", async () => {
    const owner = await signedIn();
    const { authenticator, passkey } = await register(owner);
    await owner.fetch("/api/auth/passkey/delete", { method: "POST", body: { id: passkey.id } });
    const res = await signInWith(new Browser(), authenticator);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "PASSKEY_NOT_FOUND" } });
  });

  it("re-checks ALLOWED_EMAIL_DOMAINS: no session for an address outside them", async () => {
    const { authenticator } = await register(await signedIn());
    const restricted: Env = { ...env, ALLOWED_EMAIL_DOMAINS: "acme.com" };
    const browser = new Browser(restricted);
    const res = await signInWith(browser, authenticator);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "domain_restricted" } });
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`))).toBe(false);
  });

  it("is same-origin only", async () => {
    const { authenticator } = await register(await signedIn());
    const browser = new Browser();
    const options = await authenticateOptions(browser);
    const res = await browser.fetch("/api/auth/passkey/sign-in", {
      method: "POST",
      headers: { Origin: "https://tidemark.deskdrawer.work" },
      body: { response: await authenticator.get(options) },
    });
    expect(res.status).toBe(403);
  });

  it("rate-limits the unauthenticated options request per IP, on its own budget", async () => {
    const browser = new Browser();
    const statuses: number[] = [];
    for (let i = 0; i < 81 && !statuses.includes(429); i++) {
      statuses.push(
        (await browser.fetch("/api/auth/passkey/generate-authenticate-options")).status,
      );
    }
    expect(statuses).toContain(429);
  });

  it("can't be reached through better-auth's own endpoints", async () => {
    const { authenticator } = await register(await signedIn());
    const browser = new Browser();
    const options = await authenticateOptions(browser);
    const body = { response: await authenticator.get(options) };
    expect(
      (
        await browser.fetch("/api/auth/passkey/verify-authentication", {
          method: "POST",
          body,
        })
      ).status,
    ).toBe(404);
    // Even mounted directly, the handler refuses them.
    for (const path of [
      "/passkey/verify-authentication",
      "/passkey/verify-registration",
      "/passkey/generate-authenticate-options",
      "/passkey/list-user-passkeys",
    ]) {
      const res = await getAuth(env).handler(
        new Request(`${ORIGIN}/api/auth${path}`, {
          method: path.includes("verify") ? "POST" : "GET",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          ...(path.includes("verify") ? { body: JSON.stringify(body) } : {}),
        }),
      );
      expect({ path, status: res.status }).toEqual({ path, status: 404 });
    }
  });
});

describe("managing passkeys", () => {
  it("renames and deletes only the owner's passkeys", async () => {
    const owner = await signedIn();
    const other = await signedIn();
    const { passkey } = await register(owner);

    const rename = (browser: Browser, name: unknown) =>
      browser.fetch("/api/auth/passkey/rename", { method: "POST", body: { id: passkey.id, name } });
    expect((await rename(other, "Mine now")).status).toBe(404);
    expect((await rename(owner, "  ")).status).toBe(400);
    expect((await rename(owner, "x".repeat(81))).status).toBe(400);
    const renamed = await rename(owner, "  Work laptop\u0007 ");
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { passkey: PasskeyView }).passkey.name).toBe("Work laptop");

    const remove = (browser: Browser) =>
      browser.fetch("/api/auth/passkey/delete", { method: "POST", body: { id: passkey.id } });
    expect((await remove(other)).status).toBe(404);
    const removed = await remove(owner);
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({
      ok: true,
      credentialId: passkey.credentialId,
      userHandle: passkey.userHandle,
    });
    expect((await list(owner)).passkeys).toEqual([]);
  });

  it("needs a session, and same-origin for changes", async () => {
    expect((await new Browser().fetch("/api/auth/passkey/list")).status).toBe(401);
    const owner = await signedIn();
    const { passkey } = await register(owner);
    const res = await owner.fetch("/api/auth/passkey/delete", {
      method: "POST",
      headers: { Origin: "https://tidemark.deskdrawer.work" },
      body: { id: passkey.id },
    });
    expect(res.status).toBe(403);
  });

  it("goes with the account", async () => {
    const owner = await signedIn();
    const { authenticator } = await register(owner);
    const user = await owner.me();
    await env.DB.prepare("delete from users where id = ?").bind(user?.id).run();
    const res = await signInWith(new Browser(), authenticator);
    expect(await res.json()).toMatchObject({ error: { code: "PASSKEY_NOT_FOUND" } });
  });
});
