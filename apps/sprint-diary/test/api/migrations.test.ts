/**
 * Data migrations, replayed against seeded data: the setup file has already
 * applied every migration to an empty database, so this seeds rows as they
 * looked before a migration and runs that migration's statements again.
 */
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

function migration(name: string): string[] {
  const found = env.TEST_MIGRATIONS.find((m) => m.name === name);
  if (!found) throw new Error(`No migration ${name}`);
  return found.queries;
}

const count = async (sql: string, ...params: unknown[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...params)
      .first<{ n: number }>()
  )?.n;

describe("0002_passwordless", () => {
  it("removes passwords, unproven sessions and reset tokens, and nothing else", async () => {
    const now = Date.now();
    const later = now + 86_400_000;
    const id = (p: string) => `${p}-${crypto.randomUUID()}`;
    const legacy = id("legacy"); // password sign-up, never verified
    const verifiedWithPassword = id("verified-pw"); // verified, also had a password
    const linkUser = id("link"); // signed up by magic link
    const user = (uid: string, verified: 0 | 1) =>
      env.DB.prepare(
        "insert into users (id, name, email, email_verified, created_at, updated_at) values (?, 'U', ?, ?, ?, ?)",
      ).bind(uid, `${uid}@example.com`, verified, now, now);
    const credential = (uid: string) =>
      env.DB.prepare(
        "insert into accounts (id, account_id, provider_id, user_id, password, created_at, updated_at) values (?, ?, 'credential', ?, 'pbkdf2-sha256$100000$a$b', ?, ?)",
      ).bind(id("acc"), uid, uid, now, now);
    const session = (uid: string) =>
      env.DB.prepare(
        "insert into sessions (id, token, user_id, expires_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?)",
      ).bind(id("s"), `token-${uid}`, uid, later, now, now);
    const verification = (identifier: string) =>
      env.DB.prepare(
        "insert into verifications (id, identifier, value, expires_at, created_at, updated_at) values (?, ?, 'v', ?, ?, ?)",
      ).bind(id("v"), identifier, later, now, now);

    const resetToken = `reset-password:${id("tok")}`;
    const signInCode = `sign-in-otp-${linkUser}@example.com`;
    await env.DB.batch([
      user(legacy, 0),
      user(verifiedWithPassword, 1),
      user(linkUser, 1),
      credential(legacy),
      credential(verifiedWithPassword),
      session(legacy),
      session(verifiedWithPassword),
      session(linkUser),
      verification(resetToken),
      verification(signInCode),
    ]);

    await env.DB.batch(migration("0002_passwordless.sql").map((q) => env.DB.prepare(q)));

    expect(await count("select count(*) as n from accounts where provider_id = 'credential'")).toBe(
      0,
    );
    // Sessions end only for the unproven account.
    expect(await count("select count(*) as n from sessions where user_id = ?", legacy)).toBe(0);
    expect(
      await count("select count(*) as n from sessions where user_id = ?", verifiedWithPassword),
    ).toBe(1);
    expect(await count("select count(*) as n from sessions where user_id = ?", linkUser)).toBe(1);
    // Users themselves stay (the legacy one signs in by link or code later).
    expect(
      await count(
        "select count(*) as n from users where id in (?, ?, ?)",
        legacy,
        verifiedWithPassword,
        linkUser,
      ),
    ).toBe(3);
    expect(
      await count("select count(*) as n from verifications where identifier = ?", resetToken),
    ).toBe(0);
    expect(
      await count("select count(*) as n from verifications where identifier = ?", signInCode),
    ).toBe(1);
  });
});

describe("0003_passkeys", () => {
  it("keeps credential ids unique and goes with the user", async () => {
    const now = Date.now();
    const uid = `pk-${crypto.randomUUID()}`;
    const credentialId = `cred-${crypto.randomUUID()}`;
    const passkey = (id: string) =>
      env.DB.prepare(
        "insert into passkeys (id, public_key, user_id, credential_id, counter, device_type, backed_up, created_at) values (?, 'pk', ?, ?, 0, 'multiDevice', 1, ?)",
      ).bind(id, uid, credentialId, now);
    await env.DB.batch([
      env.DB.prepare(
        "insert into users (id, name, email, email_verified, created_at, updated_at) values (?, 'U', ?, 1, ?, ?)",
      ).bind(uid, `${uid}@example.com`, now, now),
      passkey(`${uid}-1`),
    ]);
    await expect(passkey(`${uid}-2`).run()).rejects.toThrow(/UNIQUE/);
    await env.DB.prepare("delete from users where id = ?").bind(uid).run();
    expect(await count("select count(*) as n from passkeys where user_id = ?", uid)).toBe(0);
  });
});

describe("0004_google_accounts", () => {
  it("keeps one provider identity on one user, and stores the provider's address", async () => {
    const now = Date.now();
    const uid = (p: string) => `${p}-${crypto.randomUUID()}`;
    const [first, second] = [uid("g1"), uid("g2")];
    const sub = `sub-${crypto.randomUUID()}`;
    const user = (id: string) =>
      env.DB.prepare(
        "insert into users (id, name, email, email_verified, created_at, updated_at) values (?, 'U', ?, 1, ?, ?)",
      ).bind(id, `${id}@example.com`, now, now);
    const link = (userId: string) =>
      env.DB.prepare(
        "insert into accounts (id, account_id, provider_id, user_id, email, created_at, updated_at) values (?, ?, 'google', ?, 'ada@gmail.com', ?, ?)",
      ).bind(uid("acc"), sub, userId, now, now);
    await env.DB.batch([user(first), user(second), link(first)]);
    await expect(link(second).run()).rejects.toThrow(/UNIQUE/);
    expect(
      await env.DB.prepare("select email from accounts where account_id = ?")
        .bind(sub)
        .first<{ email: string }>(),
    ).toEqual({ email: "ada@gmail.com" });
  });
});
