/**
 * The sign-in email, end to end on the login origin: requests go through the
 * real app, Resend calls are intercepted, and the emailed link or code is
 * used. Moved from apps/sprint-diary/test/api/email.test.ts and extended
 * with what central login adds: per-app branding and the return row.
 */
import { env } from "cloudflare:workers";
import { returnRowIdentifier } from "@workspace/accounts/central";
import { DOMAIN_RESTRICTED_MESSAGE, nameFromEmail, signInEmail } from "@workspace/accounts/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../../src/worker/app";
import {
  Browser,
  codeIn,
  linkIn,
  mailEnv,
  ORIGIN,
  Outbox,
  type SentEmail,
  signedIn,
  TIDEMARK,
  tokenIn,
  uniqueEmail,
} from "../helpers";

const outbox = new Outbox();
beforeEach(() => {
  outbox.install();
});
afterEach(() => vi.restoreAllMocks());

const browser = () => new Browser(mailEnv);
const wrongCode = (code: string) => (code === "000000" ? "111111" : "000000");

const returnRow = async (mail: SentEmail) =>
  env.DB.prepare("select value, expires_at from verifications where identifier = ?")
    .bind(await returnRowIdentifier(tokenIn(mail)))
    .first<{ value: string; expires_at: number }>();

describe("the sign-in email", () => {
  it("is one email holding both a link and a code, branded for the app it signs in to", async () => {
    const email = uniqueEmail("both");
    expect((await browser().requestEmail(email)).status).toBe(200);
    const mail = await outbox.next();
    expect(await outbox.settle()).toHaveLength(1);
    expect(mail.to).toEqual([email]);
    expect(mail.from).toBe('"Tidemark" <noreply@mail.deskdrawer.work>');
    expect(mail.subject).toBe("Sign in to Tidemark");
    expect(mail.subject).not.toContain(codeIn(mail));
    expect(mail.text).toContain("click the link, or enter this code");
    expect(mail.text).toContain("Your Desk Drawer account works in all of its apps.");
    expect(mail.html).toContain("Click the button below, or enter this code in Tidemark:");
    // Tidemark's accessible accent on the button.
    expect(mail.html).toContain("background:#356246");
    // The confirm page on the login origin, with the token in the fragment
    // (never sent to a server) and nothing else: the destination stays here.
    expect(linkIn(mail)).toMatch(
      /^https:\/\/accounts\.deskdrawer\.work\/auth\/confirm#token=[A-Za-z0-9]+$/,
    );
    expect(mail.html).toContain(`${codeIn(mail).slice(0, 3)} ${codeIn(mail).slice(3)}`);
  });

  it.each([
    ["https://poker.deskdrawer.work/rooms/abc", "Planning Poker", "#4f46e5"],
    ["https://sandglass.deskdrawer.work/", "Sandglass", "#a83c00"],
    ["https://sprintdiary.deskdrawer.work/teams", "Sprint Diary", "#0a6f61"],
    ["https://deskdrawer.work/", "Desk Drawer", "#7d5510"],
    ["https://accounts.deskdrawer.work/account", "Desk Drawer", "#7d5510"],
  ])("for %s is from %s", async (returnTo, name, accent) => {
    await browser().requestEmail(uniqueEmail(), { metadata: { returnTo } });
    const mail = await outbox.next();
    expect(mail.from).toBe(`"${name}" <noreply@mail.deskdrawer.work>`);
    expect(mail.subject).toBe(`Sign in to ${name}`);
    expect(mail.html).toContain(`background:${accent}`);
  });

  it.each([
    ["no destination", {}],
    ["a destination outside the suite", { metadata: { returnTo: "https://evil.example/" } }],
    [
      "a look-alike host",
      { metadata: { returnTo: "https://tidemark.deskdrawer.work.evil.example/" } },
    ],
    ["a non-string", { metadata: { returnTo: 42 } }],
  ])("with %s falls back to the home app", async (_, extra) => {
    const res = await browser().fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email: uniqueEmail("home"), ...extra },
    });
    expect(res.status).toBe(200);
    const mail = await outbox.next();
    expect(mail.subject).toBe("Sign in to Desk Drawer");
    expect(JSON.parse((await returnRow(mail))?.value ?? "null")).toEqual({
      app: "home",
      returnTo: "https://deskdrawer.work/",
    });
  });

  it("can't be branded by the browser: only the destination is read", async () => {
    await browser().requestEmail(uniqueEmail(), {
      metadata: { returnTo: `${TIDEMARK}/`, app: "poker", productName: "Bank Login" },
    });
    const mail = await outbox.next();
    expect(mail.subject).toBe("Sign in to Tidemark");
    expect(mail.html).not.toContain("Bank Login");
  });

  it("answers the same, in the API's error shape, for a malformed address", async () => {
    const res = await browser().requestEmail("not-an-email");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message).toBeTruthy();
    expect(await outbox.settle()).toHaveLength(0);
  });
});

describe("where the link leads", () => {
  it("keeps the destination server-side, keyed by a hash of the token, until the link expires", async () => {
    await browser().requestEmail(uniqueEmail());
    const mail = await outbox.next();
    const row = await returnRow(mail);
    expect(JSON.parse(row?.value ?? "null")).toEqual({
      app: "tidemark",
      returnTo: `${TIDEMARK}/entries/7`,
    });
    const minutes = ((row?.expires_at ?? 0) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
    // The token itself is never stored in the clear.
    const raw = await env.DB.prepare(
      "select count(*) as n from verifications where identifier like ? or value like ?",
    )
      .bind(`%${tokenIn(mail)}%`, `%${tokenIn(mail)}%`)
      .first<{ n: number }>();
    expect(raw?.n).toBe(0);
  });

  it("is answered by the confirm POST, opened in any browser, and the row is used up", async () => {
    await browser().requestEmail(uniqueEmail());
    const mail = await outbox.next();
    // Another browser (say, the phone the email was read on).
    const phone = browser();
    const res = await phone.confirm(mail);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      email: mail.to[0],
      redirect: `${TIDEMARK}/entries/7`,
    });
    expect(await returnRow(mail)).toBeNull();
  });

  it("can lead back to the login origin's own account page", async () => {
    await browser().requestEmail(uniqueEmail(), {
      metadata: { returnTo: `${ORIGIN}/account` },
    });
    const res = await browser().confirm(await outbox.next());
    expect(await res.json()).toMatchObject({ redirect: `${ORIGIN}/account` });
  });

  it("falls back to home when the row is gone or expired", async () => {
    await browser().requestEmail(uniqueEmail());
    const mail = await outbox.next();
    await env.DB.prepare("update verifications set expires_at = ? where identifier = ?")
      .bind(Date.now() - 1000, await returnRowIdentifier(tokenIn(mail)))
      .run();
    const res = await browser().confirm(mail);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ redirect: "https://deskdrawer.work/" });
  });

  it("re-validates the stored destination, so a tampered row leads home", async () => {
    await browser().requestEmail(uniqueEmail());
    const mail = await outbox.next();
    await env.DB.prepare("update verifications set value = ? where identifier = ?")
      .bind(
        JSON.stringify({ app: "tidemark", returnTo: "https://evil.example/" }),
        await returnRowIdentifier(tokenIn(mail)),
      )
      .run();
    const res = await browser().confirm(mail);
    expect(await res.json()).toMatchObject({ redirect: "https://deskdrawer.work/" });
  });

  it("isn't used by a code sign-in: the page sends its own destination to /api/continue", async () => {
    const email = uniqueEmail();
    const b = browser();
    await b.requestEmail(email);
    const mail = await outbox.next();
    expect((await b.enterCode(email, codeIn(mail))).status).toBe(200);
    // The link (and its destination) still work until they expire.
    expect(await returnRow(mail)).not.toBeNull();
  });
});

describe("signing in with the code", () => {
  it("signs in an existing user, keeping their name", async () => {
    const existing = await signedIn("Coder", undefined, mailEnv);
    const b = browser();
    await b.requestEmail(existing.email, { name: "Someone Else" });
    const res = await b.enterCode(existing.email, codeIn(await outbox.next()));
    expect(res.status).toBe(200);
    expect(await b.me()).toMatchObject({ email: existing.email, name: "Coder" });
  });

  it("creates an account for a new email, with the name given or one from the address", async () => {
    const named = browser();
    const a = uniqueEmail("named");
    await named.requestEmail(a, { name: "  Nadia  " });
    await named.enterCode(a, codeIn(await outbox.next()), { name: "  Nadia  " });
    expect((await named.me())?.name).toBe("Nadia");

    const unnamed = browser();
    const b = `ada.lovelace-${crypto.randomUUID().slice(0, 4)}@example.com`;
    await unnamed.requestEmail(b);
    await unnamed.enterCode(b, codeIn(await outbox.next(2)));
    expect(await unnamed.me()).toMatchObject({ email: b, name: nameFromEmail(b) });
  });

  it("matches the address case-insensitively", async () => {
    const email = uniqueEmail("Mixed.Case");
    const b = browser();
    await b.requestEmail(email);
    const code = codeIn(await outbox.next());
    expect((await b.enterCode(email.toUpperCase(), code)).status).toBe(200);
    expect((await b.me())?.email).toBe(email.toLowerCase());
  });

  it("works once", async () => {
    const email = uniqueEmail("once");
    await browser().requestEmail(email);
    const code = codeIn(await outbox.next());
    expect((await browser().enterCode(email, code)).status).toBe(200);
    expect((await browser().enterCode(email, code)).status).toBe(400);
  });

  it("is replaced by a resend; the first link keeps working", async () => {
    const email = uniqueEmail("resend");
    const b = browser();
    await b.requestEmail(email);
    const first = await outbox.next();
    await b.requestEmail(email);
    const second = codeIn(await outbox.next(2));
    if (codeIn(first) !== second) {
      expect((await b.enterCode(email, codeIn(first))).status).toBe(400);
    }
    expect((await b.enterCode(email, second)).status).toBe(200);
    expect((await browser().confirm(first)).status).toBe(200);
  });

  it("locks the code after 5 wrong guesses", async () => {
    const email = uniqueEmail("guess");
    const b = browser();
    await b.requestEmail(email);
    const code = codeIn(await outbox.next());
    for (let i = 0; i < 5; i++) {
      const res = await b.enterCode(email, wrongCode(code));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "INVALID_OTP" } });
    }
    const right = await b.enterCode(email, code);
    expect(right.status).toBe(403);
    expect(await right.json()).toMatchObject({ error: { code: "TOO_MANY_ATTEMPTS" } });
    expect(await b.me()).toBeNull();
  });

  it("refuses an expired code", async () => {
    const email = uniqueEmail("late");
    const b = browser();
    await b.requestEmail(email);
    const code = codeIn(await outbox.next());
    await env.DB.prepare("update verifications set expires_at = ? where identifier = ?")
      .bind(Date.now() - 1000, `sign-in-otp-${email}`)
      .run();
    const res = await b.enterCode(email, code);
    expect(res.status).toBe(400);
    const { error } = (await res.json()) as { error: { code: string } };
    expect(["INVALID_OTP", "OTP_EXPIRED"]).toContain(error.code);
  });
});

describe("abuse limits per address", () => {
  const guessesOf = (email: string) =>
    env.DB.prepare("select value from verifications where identifier = ?")
      .bind(`sign-in-guesses-${email}`)
      .first<{ value: string }>();

  it("caps wrong codes across resends, then emails only the link", async () => {
    const email = uniqueEmail("brute");
    for (let round = 1; round <= 3; round++) {
      await browser().requestEmail(email);
      const code = codeIn(await outbox.next(round));
      const guesser = browser();
      for (let i = 0; i < 5; i++) {
        expect((await guesser.enterCode(email, wrongCode(code))).status).toBe(400);
      }
    }
    expect((await guessesOf(email))?.value).toBe("15");

    const b = browser();
    expect((await b.requestEmail(email)).status).toBe(200);
    const mail = await outbox.next(4);
    expect(mail.text).not.toMatch(/Code: \d{6}/);
    const refused = await b.enterCode(email, "123456");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "TOO_MANY_ATTEMPTS" } });
    // The link still works (it can't be guessed), and clears the count.
    expect((await b.confirm(mail)).status).toBe(200);
    expect((await b.me())?.email).toBe(email);
    expect(await guessesOf(email)).toBeNull();
  });

  it("clears the wrong-code count on a successful code sign-in", async () => {
    const email = uniqueEmail("typo");
    const b = browser();
    await b.requestEmail(email);
    const code = codeIn(await outbox.next());
    await b.enterCode(email, wrongCode(code));
    expect((await guessesOf(email))?.value).toBe("1");
    expect((await b.enterCode(email, code)).status).toBe(200);
    expect(await guessesOf(email)).toBeNull();
  });

  it("doesn't count guesses for an address with no code outstanding", async () => {
    const email = uniqueEmail("bystander");
    const guesser = browser();
    for (let i = 0; i < 3; i++) {
      expect((await guesser.enterCode(email, "123456")).status).toBe(400);
    }
    expect(await guessesOf(email)).toBeNull();
  });

  it("sends at most 5 sign-in emails per address per 15 minutes, answering the same", async () => {
    const email = uniqueEmail("flood");
    const answers = new Set<string>();
    for (let i = 0; i < 7; i++) {
      const res = await browser().requestEmail(email);
      answers.add(`${res.status} ${await res.text()}`);
    }
    await outbox.next(5);
    expect(await outbox.settle()).toHaveLength(5);
    expect([...answers]).toEqual(['200 {"status":true}']);
  });
});

describe("signing in with the link", () => {
  it("signs in on the confirm page's POST, once; the link and the code are independent", async () => {
    const existing = await signedIn("Mags", undefined, mailEnv);
    const b = browser();
    await b.requestEmail(existing.email);
    const mail = await outbox.next();

    const confirmed = await b.confirm(mail);
    expect(confirmed.status).toBe(200);
    expect(confirmed.headers.get("Cache-Control")).toBe("no-store");
    // Only the cookie carries the session; the body names the account (so
    // the page can flag a surprise) and where to go.
    expect(await confirmed.json()).toEqual({
      email: existing.email,
      redirect: `${TIDEMARK}/entries/7`,
    });
    expect(confirmed.headers.getSetCookie().join()).toMatch(/deskdrawer\.session_token=/);
    expect((await b.me())?.name).toBe("Mags");

    const reuse = await browser().confirm(mail);
    expect(reuse.status).toBe(400);
    expect(await reuse.json()).toMatchObject({
      error: { code: "INVALID_TOKEN", message: "This link has already been used or has expired." },
    });
    expect(reuse.headers.getSetCookie()).toEqual([]);
    expect((await browser().enterCode(existing.email, codeIn(mail))).status).toBe(200);
    expect((await browser().enterCode(existing.email, codeIn(mail))).status).toBe(400);
  });

  it("never consumes the token on a GET of the verify URL; it redirects to the confirm page", async () => {
    const email = uniqueEmail("scanner");
    await browser().requestEmail(email);
    const mail = await outbox.next();
    const token = tokenIn(mail);
    for (let i = 0; i < 2; i++) {
      const res = await browser().fetch(`/api/auth/magic-link/verify?token=${token}`);
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe(`${ORIGIN}/auth/confirm#token=${token}`);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    const b = browser();
    expect((await b.confirm(mail)).status).toBe(200);
    expect((await b.me())?.email).toBe(email);
  });

  it("refuses a cross-origin or cross-site confirm without using the token", async () => {
    await browser().requestEmail(uniqueEmail("csrf"));
    const mail = await outbox.next();
    const post = (headers: Record<string, string>) =>
      app.fetch(
        new Request(`${ORIGIN}/api/auth/confirm-link`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "10.9.9.9",
            ...headers,
          },
          body: JSON.stringify({ token: tokenIn(mail) }),
        }),
        mailEnv,
      );
    expect((await post({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ Origin: TIDEMARK })).status).toBe(403);
    expect((await post({})).status).toBe(403);
    expect((await post({ Origin: ORIGIN, "Sec-Fetch-Site": "same-site" })).status).toBe(403);
    expect((await post({ Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" })).status).toBe(200);
  });

  it("creates an account for a new email, naming it after the address", async () => {
    const email = `ada.lovelace-${crypto.randomUUID().slice(0, 4)}@example.com`;
    const b = browser();
    await b.requestEmail(email);
    await b.confirm(await outbox.next());
    expect(await b.me()).toMatchObject({ email, name: expect.stringMatching(/^Ada Lovelace/) });
  });
});

describe("ALLOWED_EMAIL_DOMAINS", () => {
  it("is checked before any link is sent, so no outside link exists to use", async () => {
    const restricted = { ...mailEnv, ALLOWED_EMAIL_DOMAINS: "acme.com" };
    const res = await new Browser(restricted).requestEmail(uniqueEmail("outsider"));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: { code: "domain_restricted", message: DOMAIN_RESTRICTED_MESSAGE },
    });
    expect(await outbox.settle()).toHaveLength(0);
  });
});

describe("accounts from the password era", () => {
  it("sign in by code: same id, now verified, password and old sessions gone", async () => {
    const email = uniqueEmail("legacy");
    const id = `legacy-${crypto.randomUUID()}`;
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "insert into users (id, name, email, email_verified, created_at, updated_at) values (?, 'Old Timer', ?, 0, ?, ?)",
      ).bind(id, email, now, now),
      env.DB.prepare(
        "insert into accounts (id, account_id, provider_id, user_id, password, created_at, updated_at) values (?, ?, 'credential', ?, 'pbkdf2-sha256$100000$x$y', ?, ?)",
      ).bind(crypto.randomUUID(), id, id, now, now),
      env.DB.prepare(
        "insert into sessions (id, token, user_id, expires_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?)",
      ).bind(crypto.randomUUID(), `old-${id}`, id, now + 86_400_000, now, now),
    ]);

    const b = browser();
    await b.requestEmail(email);
    expect((await b.enterCode(email, codeIn(await outbox.next()))).status).toBe(200);
    expect(await b.me()).toMatchObject({ id, name: "Old Timer" });

    const user = await env.DB.prepare("select email_verified from users where id = ?")
      .bind(id)
      .first<{ email_verified: number }>();
    expect(user?.email_verified).toBe(1);
    const accounts = await env.DB.prepare("select count(*) as n from accounts where user_id = ?")
      .bind(id)
      .first<{ n: number }>();
    expect(accounts?.n).toBe(0);
    const old = await env.DB.prepare("select count(*) as n from sessions where token = ?")
      .bind(`old-${id}`)
      .first<{ n: number }>();
    expect(old?.n).toBe(0);
  });
});

describe("email content", () => {
  it("escapes links in HTML", () => {
    const mail = signInEmail(
      { productName: "Tidemark", accountName: "Desk Drawer" },
      "a@b.c",
      'https://x.test/?a="1"&b=2',
      "123456",
    );
    expect(mail.html).toContain("&quot;1&quot;&amp;b=2");
    expect(mail.html).not.toMatch(/Hi /);
  });

  it.each([
    ["alice.moreau@acme.com", "Alice Moreau"],
    ["bob_okafor+diary@acme.com", "Bob Okafor Diary"],
    ["x@acme.com", "X"],
    ["jane.doe-1987@acme.com", "Jane Doe"],
    ["12345@acme.com", "12345"],
  ])("derives a name from %s", (email, name) => {
    expect(nameFromEmail(email)).toBe(name);
  });
});
