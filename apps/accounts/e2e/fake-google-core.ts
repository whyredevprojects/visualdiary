/**
 * A stand-in for Google's OAuth endpoints, enough for the accounts Worker's
 * authorization-code flow with PKCE: the consent page (answered with a
 * redirect, as if the person picked an account), the token endpoint and the
 * OpenID Connect userinfo endpoint. Paths match Google's:
 *
 * | Google                                              | Here                 |
 * | --------------------------------------------------- | -------------------- |
 * | https://accounts.google.com/o/oauth2/v2/auth        | GET /o/oauth2/v2/auth |
 * | https://oauth2.googleapis.com/token                 | POST /token          |
 * | https://openidconnect.googleapis.com/v1/userinfo    | GET /v1/userinfo     |
 *
 * Used two ways: the workerd API tests (test/api/google.test.ts) answer the
 * Worker's own `fetch` calls with `handle`, and the Playwright suite runs it
 * as a local server (./fake-google.ts) that GOOGLE_OAUTH_ORIGIN points the
 * e2e Worker at. Plain Web APIs only, so it runs in workerd and Node.
 */

export interface GoogleIdentity {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
}

/** What the consent page does next: sign in as someone, or cancel. */
export type Consent = GoogleIdentity | "deny";

interface IssuedCode {
  identity: GoogleIdentity;
  challenge: string;
  redirectUri: string;
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const randomToken = () => crypto.randomUUID().replace(/-/g, "");

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const ADA: GoogleIdentity = {
  sub: "110000000000000000001",
  email: "ada@example.com",
  email_verified: true,
  name: "Ada Lovelace",
};

export class FakeGoogle {
  /** Who the next consent signs in as. */
  next: Consent = ADA;
  /** When set, the token endpoint fails (Google down, or a bad code). */
  failToken = false;
  /** Every authorization request seen, parsed (for assertions). */
  readonly authorizations: URLSearchParams[] = [];
  readonly #codes = new Map<string, IssuedCode>();
  readonly #tokens = new Map<string, GoogleIdentity>();

  readonly client: { id: string; secret: string };

  // A plain field, not a parameter property: Node's type stripping runs this file.
  constructor(client: { id: string; secret: string }) {
    this.client = client;
  }

  /** Google's answer to `request`, or null when it isn't one of these endpoints. */
  async handle(request: Request): Promise<Response | null> {
    const url = new URL(request.url);
    if (url.pathname === "/o/oauth2/v2/auth" && request.method === "GET") {
      return this.#authorize(url);
    }
    if (url.pathname === "/token" && request.method === "POST") return this.#token(request);
    if (url.pathname === "/v1/userinfo" && request.method === "GET") return this.#userinfo(request);
    return null;
  }

  /** The consent page: checks the request, then redirects back like Google. */
  async #authorize(url: URL): Promise<Response> {
    const q = url.searchParams;
    this.authorizations.push(q);
    const redirectUri = q.get("redirect_uri");
    const state = q.get("state");
    const scopes = new Set((q.get("scope") ?? "").split(" "));
    const problem =
      q.get("client_id") !== this.client.id
        ? "invalid_client"
        : q.get("response_type") !== "code"
          ? "unsupported_response_type"
          : q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")
            ? "invalid_request: PKCE S256 required"
            : !["openid", "email", "profile"].every((s) => scopes.has(s))
              ? "invalid_scope"
              : !redirectUri || !state
                ? "invalid_request"
                : null;
    if (problem || !redirectUri || !state) {
      return new Response(`Google would show an error page: ${problem}`, { status: 400 });
    }
    const back = new URL(redirectUri);
    back.searchParams.set("state", state);
    if (this.next === "deny") {
      back.searchParams.set("error", "access_denied");
    } else {
      const code = `4/${randomToken()}`;
      this.#codes.set(code, {
        identity: this.next,
        challenge: q.get("code_challenge") ?? "",
        redirectUri,
      });
      back.searchParams.set("code", code);
      back.searchParams.set("scope", "email profile openid");
      back.searchParams.set("authuser", "0");
      back.searchParams.set("prompt", "consent");
    }
    return new Response(null, { status: 302, headers: { Location: back.toString() } });
  }

  async #token(request: Request): Promise<Response> {
    const form = new URLSearchParams(new TextDecoder().decode(await request.arrayBuffer()));
    if (this.failToken) return json({ error: "internal_failure" }, 500);
    if (
      form.get("client_id") !== this.client.id ||
      form.get("client_secret") !== this.client.secret
    ) {
      return json({ error: "invalid_client" }, 401);
    }
    if (form.get("grant_type") !== "authorization_code") {
      return json({ error: "unsupported_grant_type" }, 400);
    }
    const code = form.get("code") ?? "";
    const issued = this.#codes.get(code);
    // A code works once.
    this.#codes.delete(code);
    if (!issued || form.get("redirect_uri") !== issued.redirectUri) {
      return json({ error: "invalid_grant", error_description: "Bad Request" }, 400);
    }
    if ((await sha256Base64Url(form.get("code_verifier") ?? "")) !== issued.challenge) {
      return json({ error: "invalid_grant", error_description: "Invalid code verifier." }, 400);
    }
    const accessToken = `ya29.${randomToken()}`;
    this.#tokens.set(accessToken, issued.identity);
    return json({
      access_token: accessToken,
      expires_in: 3599,
      token_type: "Bearer",
      scope:
        "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile",
    });
  }

  #userinfo(request: Request): Response {
    const token = /^Bearer (.+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];
    const identity = token ? this.#tokens.get(token) : undefined;
    if (!identity) return json({ error: "invalid_token" }, 401);
    return json({
      sub: identity.sub,
      email: identity.email,
      email_verified: identity.email_verified,
      ...(identity.name
        ? { name: identity.name, given_name: identity.name.split(" ")[0] ?? identity.name }
        : {}),
      picture: "https://lh3.googleusercontent.com/a/default-user",
    });
  }
}
