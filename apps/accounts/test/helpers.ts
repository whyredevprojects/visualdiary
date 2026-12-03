import { env } from "cloudflare:workers";
import { expect, vi } from "vitest";
import { app } from "../src/worker/app";
import { getAuth } from "../src/worker/auth";
import type { Env } from "../src/worker/env";

export const ORIGIN = "https://accounts.deskdrawer.work";
export const TIDEMARK = "https://tidemark.deskdrawer.work";

/** The session cookie's name in production (https, COOKIE_DOMAIN set). */
export const SESSION_COOKIE = "__Secure-deskdrawer.session_token";

export const uniqueEmail = (prefix = "a") =>
  `${prefix}-${crypto.randomUUID().slice(0, 8)}@example.com`;

let ipCounter = 0;
/** A distinct client IP per caller keeps the auth rate limiter out of the way. */
export const nextIp = () => `10.1.${Math.floor(++ipCounter / 250) % 250}.${ipCounter % 250}`;

export interface SentEmail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

export const linkIn = (email: SentEmail) => {
  const match = /Link: (https?:\/\/\S+)/.exec(email.text);
  if (!match?.[1]) throw new Error(`No link in email: ${email.text}`);
  return match[1];
};

/** The token in the link's fragment (/auth/confirm#token=…). */
export const tokenIn = (email: SentEmail) => {
  const token = new URLSearchParams(new URL(linkIn(email)).hash.slice(1)).get("token");
  if (!token) throw new Error(`No token in link: ${linkIn(email)}`);
  return token;
};

export const codeIn = (email: SentEmail) => {
  const match = /Code: (\d{6})/.exec(email.text);
  if (!match?.[1]) throw new Error(`No code in email: ${email.text}`);
  return match[1];
};

/**
 * A browser on the login origin: keeps cookies, sends a same-origin Origin
 * header like the login SPA does, and doesn't follow redirects.
 */
export class Browser {
  cookies = new Map<string, string>();
  readonly ip = nextIp();

  constructor(private readonly testEnv: Env = env) {}

  cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  async fetch(
    path: string,
    init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const headers = new Headers({ Origin: ORIGIN, "CF-Connecting-IP": this.ip, ...init.headers });
    if (init.body !== undefined) headers.set("Content-Type", "application/json");
    if (this.cookies.size) headers.set("Cookie", this.cookieHeader());
    const url = path.startsWith("http") ? path : `${ORIGIN}${path}`;
    const res = await app.fetch(
      new Request(url, {
        method: init.method ?? "GET",
        headers,
        redirect: "manual",
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      }),
      this.testEnv,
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
      body: { email, metadata: { returnTo: `${TIDEMARK}/entries/7` }, ...extra },
    });
  }

  /** What the confirm page's "Sign in" button does with the emailed link. */
  confirm(mail: SentEmail) {
    return this.fetch("/api/auth/confirm-link", { method: "POST", body: { token: tokenIn(mail) } });
  }

  enterCode(email: string, otp: string, extra: Record<string, unknown> = {}) {
    return this.fetch("/api/auth/sign-in/email-otp", {
      method: "POST",
      body: { email, otp, ...extra },
    });
  }

  async me(): Promise<{ id: string; name: string; email: string } | null> {
    const res = await this.fetch("/api/auth/session");
    return ((await res.json()) as { user: { id: string; name: string; email: string } | null })
      .user;
  }
}

/** Issues a sign-in code the way the sign-in email does, without sending anything. */
export function issueSignInCode(email: string, testEnv: Env = env): Promise<string> {
  return getAuth(testEnv).api.createVerificationOTP({ body: { email, type: "sign-in" } });
}

/** A browser signed in as a fresh (or given) address by code. */
export async function signedIn(
  name?: string,
  email = uniqueEmail("user"),
  testEnv: Env = env,
): Promise<Browser & { email: string }> {
  const browser = new Browser(testEnv);
  const res = await browser.enterCode(email, await issueSignInCode(email, testEnv), {
    ...(name ? { name } : {}),
  });
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status} ${await res.text()}`);
  return Object.assign(browser, { email });
}

export const RESEND_TEST_KEY = "re_test_key";

/** An env that sends email through (intercepted) Resend, as production does. */
export const mailEnv: Env = {
  ...env,
  RESEND_API_KEY: RESEND_TEST_KEY,
  EMAIL_FROM_ADDRESS: "noreply@mail.deskdrawer.work",
};

/**
 * Records Resend calls made through fetch; other fetches go through.
 * `install()` in beforeEach, `vi.restoreAllMocks()` in afterEach.
 */
export class Outbox {
  sent: SentEmail[] = [];

  install(): this {
    this.sent = [];
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === "https://api.resend.com/emails") {
        expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${RESEND_TEST_KEY}`);
        this.sent.push(JSON.parse(String(init?.body)) as SentEmail);
        return Response.json({ id: `email_${this.sent.length}` });
      }
      return realFetch(input, init);
    });
    return this;
  }

  /** Waits for the count-th email (sends run in the background). */
  async next(count = 1): Promise<SentEmail> {
    for (let i = 0; i < 100 && this.sent.length < count; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const email = this.sent[count - 1];
    if (!email) throw new Error("No email was sent");
    return email;
  }

  /** Lets any stray background send land, so a count can be checked. */
  async settle(): Promise<SentEmail[]> {
    await new Promise((r) => setTimeout(r, 50));
    return this.sent;
  }
}
