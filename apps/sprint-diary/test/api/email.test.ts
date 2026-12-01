/**
 * Passwordless sign-in, end to end: requests go through the real app, Resend
 * calls are intercepted, and the emailed link or code is used.
 */
import { env } from "cloudflare:workers";
import { DOMAIN_RESTRICTED_MESSAGE, nameFromEmail, signInEmail } from "@workspace/accounts/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../../src/worker/app";
import { BRANDING } from "../../src/worker/auth";
import { ORIGIN, signUp } from "../helpers";

// getAuth() caches per env object, so one shared copy for this file.
const mailEnv = { ...env, RESEND_API_KEY: "re_test_key", EMAIL_FROM: "Diary <diary@example.com>" };

interface SentEmail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

let sent: SentEmail[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  sent = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://api.resend.com/emails") {
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer re_test_key");
      sent.push(JSON.parse(String(init?.body)) as SentEmail);
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }
    return realFetch(input, init);
  });
});
afterEach(() => vi.restoreAllMocks());

/** Waits for background (waitUntil) sends to land. */
async function nextEmail(count = 1): Promise<SentEmail> {
  for (let i = 0; i < 100 && sent.length < count; i++) await new Promise((r) => setTimeout(r, 10));
  const email = sent[count - 1];
  if (!email) throw new Error("No email was sent");
  return email;
}

const linkIn = (email: SentEmail) => {
  const match = /Link: (https?:\/\/\S+)/.exec(email.text);
  if (!match?.[1]) throw new Error(`No link in email: ${email.text}`);
  return match[1];
};

/** The token in the link's fragment (/auth/confirm#token=…). */
const tokenIn = (email: SentEmail) => {
  const token = new URLSearchParams(new URL(linkIn(email)).hash.slice(1)).get("token");
  if (!token) throw new Error(`No token in link: ${linkIn(email)}`);
  return token;
};

const codeIn = (email: SentEmail) => {
  const match = /Code: (\d{6})/.exec(email.text);
  if (!match?.[1]) throw new Error(`No code in email: ${email.text}`);
  return match[1];
};

class Browser {
  cookies = new Map<string, string>();
  private readonly ip =
    `10.252.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

  async fetch(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
    const headers = new Headers({ Origin: ORIGIN, "CF-Connecting-IP": this.ip });
    if (init.body !== undefined) headers.set("Content-Type", "application/json");
    if (this.cookies.size)
      headers.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const url = path.startsWith("http") ? path : `${ORIGIN}${path}`;
    const res = await app.fetch(
      new Request(url, {
        method: init.method ?? "GET",
        headers,
        redirect: "manual",
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      }),
      mailEnv,
    );
    for (const c of res.headers.getSetCookie()) {
      const [pair = ""] = c.split(";");
      const i = pair.indexOf("=");
      const value = pair.slice(i + 1);
      if (!value || /max-age=0/i.test(c)) this.cookies.delete(pair.slice(0, i));
      else this.cookies.set(pair.slice(0, i), value);
    }
    return res;
  }

  requestEmail(email: string, extra: Record<string, unknown> = {}) {
    return this.fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email, callbackURL: "/teams", ...extra },
    });
  }

  /** What the confirm page's "Sign in" button does with the emailed link. */
  confirm(mail: SentEmail) {
    return this.fetch("/api/auth/confirm-link", {
      method: "POST",
      body: { token: tokenIn(mail) },
    });
  }

  enterCode(email: string, otp: string) {
    return this.fetch("/api/auth/sign-in/email-otp", { method: "POST", body: { email, otp } });
  }

  async me(): Promise<{ user: { id: string; name: string; email: string } } | null> {
    const res = await this.fetch("/api/me");
    return res.status === 200 ? ((await res.json()) as never) : null;
  }
}

const unique = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}@example.com`;

describe("the sign-in email", () => {
  it("is one email holding both a link and a code, and says either works", async () => {
    const email = unique("both");
    expect((await new Browser().requestEmail(email)).status).toBe(200);
    const mail = await nextEmail();
    await new Promise((r) => setTimeout(r, 30));
    expect(sent).toHaveLength(1);
    expect(mail.to).toEqual([email]);
    expect(mail.from).toBe("Diary <diary@example.com>");
    expect(mail.subject).toBe("Sign in to Visual Diary");
    expect(mail.subject).not.toContain(codeIn(mail));
    expect(mail.text).toContain("click the link, or enter this code");
    expect(mail.html).toContain("Click the button below, or enter this code in Visual Diary:");
    // The confirm page, with the token in the fragment (never sent to a server).
    expect(linkIn(mail)).toMatch(/^https:\/\/diary\.test\/auth\/confirm#token=[A-Za-z0-9]+$/);
    expect(mail.html).toContain(`${codeIn(mail).slice(0, 3)} ${codeIn(mail).slice(3)}`);
  });
});

describe("signing in with the code", () => {
  it("signs in an existing user, keeping their name", async () => {
    const existing = await signUp("Coder");
    const browser = new Browser();
    await browser.requestEmail(existing.email, { name: "Someone Else" });
    const res = await browser.enterCode(existing.email, codeIn(await nextEmail()));
    expect(res.status).toBe(200);
    expect((await browser.me())?.user).toMatchObject({ email: existing.email, name: "Coder" });
  });

  it("creates an account for a new email, with the name given or one from the address", async () => {
    const named = new Browser();
    const a = unique("named");
    await named.requestEmail(a, { name: "  Nadia  " });
    await named.fetch("/api/auth/sign-in/email-otp", {
      method: "POST",
      body: { email: a, otp: codeIn(await nextEmail()), name: "  Nadia  " },
    });
    expect((await named.me())?.user.name).toBe("Nadia");

    const unnamed = new Browser();
    const b = `ada.lovelace-${crypto.randomUUID().slice(0, 4)}@example.com`;
    await unnamed.requestEmail(b);
    await unnamed.enterCode(b, codeIn(await nextEmail(2)));
    expect((await unnamed.me())?.user).toMatchObject({ email: b, name: nameFromEmail(b) });
  });

  it("matches the address case-insensitively and stores it lower-cased", async () => {
    const email = unique("Mixed.Case");
    const browser = new Browser();
    await browser.requestEmail(email);
    const code = codeIn(await nextEmail());
    expect((await browser.enterCode(email.toUpperCase(), code)).status).toBe(200);
    expect((await browser.me())?.user.email).toBe(email.toLowerCase());
  });

  it("works once", async () => {
    const email = unique("once");
    await new Browser().requestEmail(email);
    const code = codeIn(await nextEmail());
    expect((await new Browser().enterCode(email, code)).status).toBe(200);
    const again = await new Browser().enterCode(email, code);
    expect(again.status).toBe(400);
  });

  it("is replaced by a resend", async () => {
    const email = unique("resend");
    const browser = new Browser();
    await browser.requestEmail(email);
    const first = codeIn(await nextEmail());
    await browser.requestEmail(email);
    const second = codeIn(await nextEmail(2));
    if (first !== second) {
      expect((await browser.enterCode(email, first)).status).toBe(400);
    }
    expect((await browser.enterCode(email, second)).status).toBe(200);
    // The first email's link still works until it expires.
    expect((await new Browser().confirm(sent[0] as SentEmail)).status).toBe(200);
  });

  it("refuses a wrong code, then locks the code after 5 wrong guesses", async () => {
    const email = unique("guess");
    const browser = new Browser();
    await browser.requestEmail(email);
    const code = codeIn(await nextEmail());
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const res = await browser.enterCode(email, wrong);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_OTP" });
    }
    const right = await browser.enterCode(email, code);
    expect(right.status).toBe(403);
    expect(await right.json()).toMatchObject({ code: "TOO_MANY_ATTEMPTS" });
    expect(await browser.me()).toBeNull();
  });

  it("refuses an expired code", async () => {
    const email = unique("late");
    const browser = new Browser();
    await browser.requestEmail(email);
    const code = codeIn(await nextEmail());
    await env.DB.prepare("update verifications set expires_at = ? where identifier = ?")
      .bind(Date.now() - 1000, `sign-in-otp-${email}`)
      .run();
    const res = await browser.enterCode(email, code);
    expect(res.status).toBe(400);
    // Usually INVALID_OTP: better-auth sweeps expired rows whenever it reads
    // one (our guess-cap check does, first), so the code is simply gone.
    // The browser's message covers both ("isn't right, or it has expired").
    const { code: reason } = (await res.json()) as { code: string };
    expect(["INVALID_OTP", "OTP_EXPIRED"]).toContain(reason);
  });
});

describe("abuse limits per address", () => {
  const guessesOf = (email: string) =>
    env.DB.prepare("select value from verifications where identifier = ?")
      .bind(`sign-in-guesses-${email}`)
      .first<{ value: string }>();

  it("caps wrong codes across resends, then emails only the link", async () => {
    const email = unique("brute");
    // Three emails, five wrong guesses each (each code's own limit), each
    // batch from a fresh IP so the per-IP limiter isn't what stops it.
    for (let round = 1; round <= 3; round++) {
      await new Browser().requestEmail(email);
      const code = codeIn(await nextEmail(round));
      const wrong = code === "000000" ? "111111" : "000000";
      const guesser = new Browser();
      for (let i = 0; i < 5; i++) {
        expect((await guesser.enterCode(email, wrong)).status).toBe(400);
      }
    }
    expect((await guessesOf(email))?.value).toBe("15");

    // Now even a fresh email carries no code, and code sign-in is refused.
    const browser = new Browser();
    expect((await browser.requestEmail(email)).status).toBe(200);
    const mail = await nextEmail(4);
    expect(mail.text).not.toMatch(/Code: \d{6}/);
    const refused = await browser.enterCode(email, "123456");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "TOO_MANY_ATTEMPTS" });
    // The link still works: it can't be guessed.
    expect((await browser.confirm(mail)).status).toBe(200);
    expect((await browser.me())?.user.email).toBe(email);
  });

  it("clears the wrong-code count on a successful sign-in", async () => {
    const email = unique("typo");
    const browser = new Browser();
    await browser.requestEmail(email);
    const code = codeIn(await nextEmail());
    await browser.enterCode(email, code === "000000" ? "111111" : "000000");
    expect((await guessesOf(email))?.value).toBe("1");
    expect((await browser.enterCode(email, code)).status).toBe(200);
    expect(await guessesOf(email)).toBeNull();
  });

  it("clears the wrong-code count on a successful link sign-in too", async () => {
    const email = unique("linky");
    const browser = new Browser();
    await browser.requestEmail(email);
    const mail = await nextEmail();
    await browser.enterCode(email, codeIn(mail) === "000000" ? "111111" : "000000");
    expect((await guessesOf(email))?.value).toBe("1");
    expect((await browser.confirm(mail)).status).toBe(200);
    expect(await guessesOf(email)).toBeNull();
  });

  it("doesn't count guesses for an address with no code outstanding", async () => {
    // Otherwise anyone could lock out any address without it ever asking.
    const email = unique("bystander");
    const guesser = new Browser();
    for (let i = 0; i < 3; i++) {
      expect((await guesser.enterCode(email, "123456")).status).toBe(400);
    }
    expect(await guessesOf(email)).toBeNull();
  });

  it("sends at most 5 sign-in emails per address per 15 minutes, answering the same", async () => {
    const email = unique("flood");
    const answers = new Set<string>();
    for (let i = 0; i < 7; i++) {
      const res = await new Browser().requestEmail(email);
      answers.add(`${res.status} ${await res.text()}`);
    }
    await nextEmail(5);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(5);
    expect([...answers]).toEqual(['200 {"status":true}']);
  });
});

describe("signing in with the link", () => {
  it("signs in on the confirm page's POST, once; the link and the code are independent", async () => {
    const existing = await signUp("Mags");
    const browser = new Browser();
    await browser.requestEmail(existing.email);
    const mail = await nextEmail();

    const confirmed = await browser.confirm(mail);
    expect(confirmed.status).toBe(200);
    expect(confirmed.headers.get("Cache-Control")).toBe("no-store");
    // Only the cookie (the session token stays out of page scripts' reach),
    // plus the account it signed in, so the page can flag a surprise.
    expect(await confirmed.json()).toEqual({ status: true, email: existing.email });
    expect(confirmed.headers.getSetCookie().join()).toMatch(/session_token=/);
    expect((await browser.me())?.user.name).toBe("Mags");

    // Single use.
    const reuse = await new Browser().confirm(mail);
    expect(reuse.status).toBe(400);
    expect(await reuse.json()).toMatchObject({
      error: { code: "INVALID_TOKEN", message: "This link has already been used or has expired." },
    });
    expect(reuse.headers.getSetCookie()).toEqual([]);
    // Using the link leaves the code working…
    expect((await new Browser().enterCode(existing.email, codeIn(mail))).status).toBe(200);
    // …and the code, like the link, works once.
    expect((await new Browser().enterCode(existing.email, codeIn(mail))).status).toBe(400);
  });

  it("never consumes the token on a GET of the old verify URL; it redirects to the confirm page", async () => {
    const email = unique("scanner");
    await new Browser().requestEmail(email);
    const mail = await nextEmail();
    const token = tokenIn(mail);

    // What a link scanner (or an email sent before the confirm page) does.
    for (let i = 0; i < 2; i++) {
      const res = await new Browser().fetch(
        `/api/auth/magic-link/verify?token=${token}&callbackURL=%2F`,
      );
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe(`${ORIGIN}/auth/confirm#token=${token}`);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    // The token is still good.
    const browser = new Browser();
    expect((await browser.confirm(mail)).status).toBe(200);
    expect((await browser.me())?.user.email).toBe(email);
  });

  it("refuses a cross-origin or cross-site confirm without using the token", async () => {
    const email = unique("csrf");
    await new Browser().requestEmail(email);
    const mail = await nextEmail();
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
    expect((await post({})).status).toBe(403);
    expect((await post({ Origin: ORIGIN, "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await post({ Origin: ORIGIN, "Sec-Fetch-Site": "same-site" })).status).toBe(403);
    // Still unused.
    expect((await post({ Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" })).status).toBe(200);
  });

  it("creates an account for a new email, naming it after the address", async () => {
    const email = `ada.lovelace-${crypto.randomUUID().slice(0, 4)}@example.com`;
    const browser = new Browser();
    await browser.requestEmail(email);
    await browser.confirm(await nextEmail());
    const me = await browser.me();
    expect(me?.user.email).toBe(email);
    expect(me?.user.name).toMatch(/^Ada Lovelace/);
  });
});

describe("links from another product and ALLOWED_EMAIL_DOMAINS", () => {
  // This product restricts sign-up to acme.com; another product (mailEnv,
  // open sign-up) shares the identity database and so its link tokens.
  const restricted = { ...mailEnv, ALLOWED_EMAIL_DOMAINS: "acme.com" };
  const confirmHere = (mail: SentEmail) =>
    app.fetch(
      new Request(`${ORIGIN}/api/auth/confirm-link`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": "10.8.8.8",
        },
        body: JSON.stringify({ token: tokenIn(mail) }),
      }),
      restricted,
    );
  const sessionsOf = async (email: string) =>
    (
      await env.DB.prepare(
        "select count(*) as n from sessions join users on users.id = sessions.user_id where users.email = ?",
      )
        .bind(email)
        .first<{ n: number }>()
    )?.n;

  it("won't sign an existing outside account in here", async () => {
    const outsider = await signUp("Outsider");
    const before = await sessionsOf(outsider.email);
    await new Browser().requestEmail(outsider.email);
    const res = await confirmHere(await nextEmail());
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: { code: "domain_restricted", message: DOMAIN_RESTRICTED_MESSAGE },
    });
    expect(res.headers.getSetCookie()).toEqual([]);
    // The session better-auth created is gone again.
    expect(await sessionsOf(outsider.email)).toBe(before);
  });

  it("won't create an outside account here either", async () => {
    const email = unique("newcomer");
    await new Browser().requestEmail(email);
    const res = await confirmHere(await nextEmail());
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "domain_restricted" } });
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("accounts from the password era", () => {
  it("sign in by code: same id, now verified, password and old sessions gone", async () => {
    const email = unique("legacy");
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

    const browser = new Browser();
    await browser.requestEmail(email);
    expect((await browser.enterCode(email, codeIn(await nextEmail()))).status).toBe(200);
    expect((await browser.me())?.user).toMatchObject({ id, name: "Old Timer" });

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
    const mail = signInEmail(BRANDING, "a@b.c", 'https://x.test/?a="1"&b=2', "123456");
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
