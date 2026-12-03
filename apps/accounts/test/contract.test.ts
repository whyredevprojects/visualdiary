/**
 * The accounts service contract (packages/accounts/src/service/api.ts), held
 * against both implementations: the real AccountsService entrypoint of this
 * Worker, and the fake every app's tests and dev servers use
 * (@workspace/accounts/testing). Whatever an app relies on from the fake
 * must be true of the real thing; this is where that is checked.
 */
import { env, exports } from "cloudflare:workers";
import { type AccountsApi, GET_USERS_MAX, NAME_MAX } from "@workspace/accounts/service";
import { describe, expect, it } from "vitest";
import { signedIn, uniqueEmail } from "./helpers";

interface Driver {
  name: string;
  service: () => AccountsApi;
  kind: "accounts" | "fake";
  /** Signs a new user in; answers the Cookie header a browser would send. */
  signIn(email: string, name?: string): Promise<string>;
  /** Signs in with a session that is due to be renewed on its next use. */
  signInDueForRenewal(email: string): Promise<string>;
}

const real: Driver = {
  name: "AccountsService (real)",
  kind: "accounts",
  service: () => (exports as unknown as { AccountsService: AccountsApi }).AccountsService,
  async signIn(email, name) {
    return (await signedIn(name, email)).cookieHeader();
  },
  async signInDueForRenewal(email) {
    const cookie = await real.signIn(email);
    // better-auth renews once updateAge (1 day) has passed since the last
    // renewal: make it look two days old, with 28 days left.
    const day = 86_400_000;
    await env.DB.prepare(
      "update sessions set updated_at = ?, expires_at = ? where user_id = (select id from users where email = ?)",
    )
      .bind(Date.now() - 2 * day, Date.now() + 28 * day, email)
      .run();
    return cookie;
  },
};

const fake: Driver = {
  name: "fake",
  kind: "fake",
  service: () => env.FAKE_ACCOUNTS,
  async signIn(email, name) {
    return (await env.FAKE_ACCOUNTS.devSignIn(email, name ? { name } : {})).cookie;
  },
  async signInDueForRenewal(email) {
    return (await env.FAKE_ACCOUNTS.devSignIn(email, { renew: true })).cookie;
  },
};

describe.each([real, fake])("$name", (driver) => {
  const service = () => driver.service();

  it("says which it is", async () => {
    expect(await service().kind()).toBe(driver.kind);
  });

  describe("getSession", () => {
    it("answers null without a cookie, or with an unknown one", async () => {
      expect(await service().getSession(null)).toBeNull();
      expect(await service().getSession("")).toBeNull();
      expect(await service().getSession("other=1")).toBeNull();
      const cookie = await driver.signIn(uniqueEmail());
      expect(await service().getSession(cookie.replace(/=.*$/, "=forged"))).toBeNull();
    });

    it("answers the signed-in user: id, lower-cased email and name only", async () => {
      const email = uniqueEmail("Case");
      const cookie = await driver.signIn(email, "Ann");
      const result = await service().getSession(cookie);
      expect(result?.user).toEqual({
        id: expect.any(String),
        email: email.toLowerCase(),
        name: "Ann",
      });
      // Nothing to relay on an ordinary request.
      expect(result?.setCookie).toEqual([]);
    });

    it("finds the user among other cookies", async () => {
      const cookie = await driver.signIn(uniqueEmail(), "Mixed");
      const result = await service().getSession(`theme=dark; ${cookie}; _ga=1`);
      expect(result?.user.name).toBe("Mixed");
    });

    it("hands back a renewed cookie when the session is due for renewal", async () => {
      const cookie = await driver.signInDueForRenewal(uniqueEmail());
      const result = await service().getSession(cookie);
      expect(result).not.toBeNull();
      expect(result?.setCookie.length).toBeGreaterThan(0);
      const name = cookie.split("=")[0] ?? "";
      expect(result?.setCookie.some((c) => c.startsWith(`${name}=`))).toBe(true);
    });
  });

  describe("signOut", () => {
    it("ends the session and expires the cookie", async () => {
      const cookie = await driver.signIn(uniqueEmail());
      const { setCookie } = await service().signOut(cookie);
      const name = cookie.split("=")[0] ?? "";
      const expired = setCookie.find((c) => c.startsWith(`${name}=`));
      expect(expired).toMatch(/Max-Age=0/i);
      expect(await service().getSession(cookie)).toBeNull();
    });

    it("is harmless without a session", async () => {
      const result = await service().signOut(null);
      expect(Array.isArray(result.setCookie)).toBe(true);
    });
  });

  describe("updateName", () => {
    it("renames the signed-in user, trimmed, and answers the user", async () => {
      const cookie = await driver.signIn(uniqueEmail(), "Before");
      const result = await service().updateName(cookie, "  After  ");
      expect(result).toMatchObject({ ok: true, user: { name: "After" } });
      expect((await service().getSession(cookie))?.user.name).toBe("After");
    });

    it("refuses a blank or too-long name", async () => {
      const cookie = await driver.signIn(uniqueEmail(), "Kept");
      for (const name of ["   ", "x".repeat(NAME_MAX + 1)]) {
        expect(await service().updateName(cookie, name)).toMatchObject({
          ok: false,
          error: "invalid_name",
          message: expect.any(String),
        });
      }
      expect((await service().getSession(cookie))?.user.name).toBe("Kept");
    });

    it("accepts a name of exactly the maximum length", async () => {
      const cookie = await driver.signIn(uniqueEmail());
      const name = "y".repeat(NAME_MAX);
      expect(await service().updateName(cookie, name)).toMatchObject({ ok: true, user: { name } });
    });

    it("refuses without a session", async () => {
      expect(await service().updateName(null, "Nobody")).toMatchObject({
        ok: false,
        error: "unauthorized",
      });
    });
  });

  describe("getUsers", () => {
    it("answers id and name for the ids it knows, once each, skipping unknown ones", async () => {
      const a = (await service().getSession(await driver.signIn(uniqueEmail(), "Ada")))?.user;
      const b = (await service().getSession(await driver.signIn(uniqueEmail(), "Bo")))?.user;
      if (!a || !b) throw new Error("sign-in failed");
      const users = await service().getUsers([a.id, b.id, a.id, "no-such-user"]);
      expect(users.sort((x, y) => x.name.localeCompare(y.name))).toEqual([
        { id: a.id, name: "Ada" },
        { id: b.id, name: "Bo" },
      ]);
      expect(await service().getUsers([])).toEqual([]);
    });

    it(`takes at most ${GET_USERS_MAX} distinct ids`, async () => {
      const ids = Array.from({ length: GET_USERS_MAX }, (_, i) => `id-${i}`);
      expect(await service().getUsers([...ids, ...ids])).toEqual([]);
      // Awaited in try/catch: `expect(rpc).rejects` leaves an unhandled
      // rejection behind over RPC (plan 16).
      let error: unknown;
      try {
        await service().getUsers([...ids, "one-more"]);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(RangeError);
    });
  });
});
