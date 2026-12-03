// The fake accounts service, called over its service binding exactly as app
// Workers call it (an auxiliary Worker in vitest.config.ts).
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { GET_USERS_MAX } from "../src/service/api";

const accounts = env.ACCOUNTS;
let n = 0;
/** RPC rejections, awaited directly (expect().rejects leaves workerd's RpcPromise unhandled). */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection");
}

const email = () => `fake-${++n}-${crypto.randomUUID().slice(0, 8)}@example.com`;

describe("fake accounts service", () => {
  it("says it is the fake", async () => {
    expect(await accounts.kind()).toBe("fake");
  });

  it("has no session without a cookie, or with someone else's", async () => {
    expect(await accounts.getSession(null)).toBeNull();
    expect(await accounts.getSession("")).toBeNull();
    expect(await accounts.getSession("other=1; deskdrawer-fake.session_token=nope")).toBeNull();
  });

  it("signs in, creating the user once per address", async () => {
    const address = email();
    const first = await accounts.devSignIn(address.toUpperCase(), { name: "  Ann Example " });
    expect(first.user).toEqual({ id: expect.any(String), email: address, name: "Ann Example" });
    expect(first.setCookie).toHaveLength(1);
    expect(first.setCookie[0]).toMatch(
      /^deskdrawer-fake\.session_token=[^;]+; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax$/,
    );
    expect(first.setCookie[0]?.startsWith(`${first.cookie};`)).toBe(true);

    const second = await accounts.devSignIn(address, { name: "Ignored" });
    expect(second.user).toEqual(first.user);
    expect(second.cookie).not.toBe(first.cookie);

    const session = await accounts.getSession(`a=1; ${first.cookie}; b=2`);
    expect(session).toEqual({ user: first.user, setCookie: [] });
  });

  it("names new users from their address by default", async () => {
    const { user } = await accounts.devSignIn(`jane.doe-1987.${n++}@example.com`);
    expect(user.name).toMatch(/^Jane Doe/);
  });

  it("refuses something that isn't an email address", async () => {
    expect(String(await rejection(accounts.devSignIn("not-an-email")))).toMatch(/email/);
  });

  it("returns a renewal cookie when asked to simulate renewal", async () => {
    const { cookie } = await accounts.devSignIn(email(), { renew: true });
    const session = await accounts.getSession(cookie);
    expect(session?.setCookie).toHaveLength(1);
    expect(session?.setCookie[0]?.startsWith(`${cookie};`)).toBe(true);
  });

  it("signs out: the session ends and the cookie expires", async () => {
    const { cookie } = await accounts.devSignIn(email());
    const { setCookie } = await accounts.signOut(cookie);
    expect(setCookie).toEqual([
      "deskdrawer-fake.session_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax",
    ]);
    expect(await accounts.getSession(cookie)).toBeNull();
    // Signing out without a session still expires the cookie.
    expect((await accounts.signOut(null)).setCookie).toHaveLength(1);
  });

  it("renames the session's user", async () => {
    const { cookie, user } = await accounts.devSignIn(email());
    expect(await accounts.updateName(cookie, "  New Name ")).toEqual({
      ok: true,
      user: { ...user, name: "New Name" },
    });
    expect((await accounts.getSession(cookie))?.user.name).toBe("New Name");
    expect(await accounts.updateName(cookie, " ")).toMatchObject({
      ok: false,
      error: "invalid_name",
    });
    expect(await accounts.updateName(cookie, "x".repeat(81))).toMatchObject({
      ok: false,
      error: "invalid_name",
    });
    expect(await accounts.updateName(null, "Name")).toMatchObject({
      ok: false,
      error: "unauthorized",
    });
  });

  it("looks up display names, leaving out unknown ids, up to the cap", async () => {
    const a = await accounts.devSignIn(email(), { name: "A" });
    const b = await accounts.devSignIn(email(), { name: "B" });
    const users = await accounts.getUsers([a.user.id, "unknown", b.user.id, a.user.id]);
    expect(users).toHaveLength(2);
    expect(users).toEqual(
      expect.arrayContaining([
        { id: a.user.id, name: "A" },
        { id: b.user.id, name: "B" },
      ]),
    );
    expect(await accounts.getUsers([])).toEqual([]);
    const tooMany = Array.from({ length: GET_USERS_MAX + 1 }, (_, i) => `id-${i}`);
    expect(String(await rejection(accounts.getUsers(tooMany)))).toMatch(/at most 100/);
  });
});
