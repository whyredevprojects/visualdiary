/**
 * Password reset and magic-link sign-in, end to end: requests go through the
 * real app, Resend calls are intercepted, and the emailed links are followed.
 */
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../../src/worker/app";
import { nameFromEmail } from "../../src/worker/auth";
import { magicLinkEmail, passwordResetEmail } from "../../src/worker/email/templates";
import { ORIGIN } from "../helpers";

const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "a brand new password";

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
  const match = /https?:\/\/\S+/.exec(email.text);
  if (!match) throw new Error(`No link in email: ${email.text}`);
  return match[0];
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
}

const unique = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}@example.com`;

describe("password reset", () => {
  it("emails a link that lets the user set a new password and signs out other sessions", async () => {
    const email = unique("reset");
    const device = new Browser();
    expect(
      (
        await device.fetch("/api/auth/sign-up/email", {
          method: "POST",
          body: { name: "Rita", email, password: PASSWORD },
        })
      ).status,
    ).toBe(200);
    await device.fetch("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: PASSWORD },
    });
    expect((await device.fetch("/api/me")).status).toBe(200);

    const anon = new Browser();
    const req = await anon.fetch("/api/auth/request-password-reset", {
      method: "POST",
      body: { email, redirectTo: "/reset-password" },
    });
    expect(req.status).toBe(200);

    const mail = await nextEmail();
    expect(mail.to).toEqual([email]);
    expect(mail.from).toBe("Diary <diary@example.com>");
    expect(mail.subject).toMatch(/reset/i);

    // The emailed link validates the token and redirects to our page with it.
    const landing = await anon.fetch(linkIn(mail));
    expect(landing.status).toBe(302);
    const location = new URL(landing.headers.get("Location") ?? "", ORIGIN);
    expect(location.pathname).toBe("/reset-password");
    const token = location.searchParams.get("token");
    expect(token).toBeTruthy();

    const reset = await anon.fetch("/api/auth/reset-password", {
      method: "POST",
      body: { newPassword: NEW_PASSWORD, token },
    });
    expect(reset.status).toBe(200);

    // The token is single-use.
    const again = await anon.fetch("/api/auth/reset-password", {
      method: "POST",
      body: { newPassword: "yet another password", token },
    });
    expect(again.status).toBe(400);

    // Old sessions are revoked; the new password works, the old one doesn't.
    expect((await device.fetch("/api/me")).status).toBe(401);
    const fresh = new Browser();
    expect(
      (
        await fresh.fetch("/api/auth/sign-in/email", {
          method: "POST",
          body: { email, password: PASSWORD },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fresh.fetch("/api/auth/sign-in/email", {
          method: "POST",
          body: { email, password: NEW_PASSWORD },
        })
      ).status,
    ).toBe(200);
  });

  it("answers the same for unknown emails and sends nothing", async () => {
    const res = await new Browser().fetch("/api/auth/request-password-reset", {
      method: "POST",
      body: { email: unique("nobody"), redirectTo: "/reset-password" },
    });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(0);
  });
});

describe("magic link", () => {
  it("signs in an existing user", async () => {
    const email = unique("magic");
    await new Browser().fetch("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Mags", email, password: PASSWORD },
    });

    const browser = new Browser();
    const req = await browser.fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email, callbackURL: "/teams" },
    });
    expect(req.status).toBe(200);
    const mail = await nextEmail();
    expect(mail.to).toEqual([email]);

    const verify = await browser.fetch(linkIn(mail));
    expect(verify.status).toBe(302);
    expect(new URL(verify.headers.get("Location") ?? "", ORIGIN).pathname).toBe("/teams");
    const me = await browser.fetch("/api/me");
    expect(me.status).toBe(200);
    expect(((await me.json()) as { user: { name: string } }).user.name).toBe("Mags");

    // Single use.
    const reuse = await new Browser().fetch(linkIn(mail));
    expect(
      new URL(reuse.headers.get("Location") ?? "", ORIGIN).searchParams.get("error"),
    ).toBeTruthy();
  });

  it("creates an account for a new email, naming it after the address", async () => {
    const email = `ada.lovelace-${crypto.randomUUID().slice(0, 4)}@example.com`;
    const browser = new Browser();
    await browser.fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email, callbackURL: "/" },
    });
    await browser.fetch(linkIn(await nextEmail()));
    const me = (await (await browser.fetch("/api/me")).json()) as {
      user: { name: string; email: string };
    };
    expect(me.user.email).toBe(email);
    expect(me.user.name).toMatch(/^Ada Lovelace/);
  });
});

describe("email content", () => {
  it("escapes names and links in HTML", () => {
    const mail = passwordResetEmail("a@b.c", "<script>x</script>", 'https://x.test/?a="1"&b=2');
    expect(mail.html).not.toContain("<script>x");
    expect(mail.html).toContain("&lt;script&gt;");
    expect(mail.html).toContain("&quot;1&quot;&amp;b=2");
    expect(magicLinkEmail("a@b.c", "https://x.test/l").text).toContain("https://x.test/l");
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
