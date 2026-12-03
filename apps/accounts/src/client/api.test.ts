import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, continueUrl, ENDPOINTS, errorFrom, httpClient, TURNSTILE_HEADER } from "./api";

interface Call {
  url: string;
  init: RequestInit;
}

function stubFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const call = { url, init };
      calls.push(call);
      return respond(call);
    }),
  );
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const bodyOf = (call: Call) => JSON.parse(String(call.init.body)) as Record<string, unknown>;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("httpClient (plan 16.8)", () => {
  it("reads the config for a destination", async () => {
    const calls = stubFetch(() =>
      json({
        turnstileSiteKey: null,
        google: false,
        app: { id: "tidemark", name: "Tidemark", accent: "#487a5a", accentText: "#356246" },
        returnTo: "https://tidemark.deskdrawer.work/entries/7",
      }),
    );
    const config = await httpClient.config("https://tidemark.deskdrawer.work/entries/7");
    expect(calls[0]?.url).toBe(
      `${ENDPOINTS.config}?return_to=${encodeURIComponent("https://tidemark.deskdrawer.work/entries/7")}`,
    );
    expect(config.passkeys).toBe(false);
    expect(config.app.id).toBe("tidemark");
  });

  it("sends the email with metadata.returnTo and the Turnstile header", async () => {
    const calls = stubFetch(() => json({ status: true }));
    await httpClient.sendSignInEmail({
      email: "ada@example.com",
      name: "Ada",
      returnTo: "https://poker.deskdrawer.work/",
      turnstileToken: "tok",
    });
    const call = calls[0];
    if (!call) throw new Error("no request");
    expect(call.url).toBe("/api/auth/sign-in/magic-link");
    expect(call.init.method).toBe("POST");
    expect(bodyOf(call)).toEqual({
      email: "ada@example.com",
      name: "Ada",
      metadata: { returnTo: "https://poker.deskdrawer.work/" },
    });
    expect(new Headers(call.init.headers).get(TURNSTILE_HEADER)).toBe("tok");
    expect(new Headers(call.init.headers).get("content-type")).toBe("application/json");
  });

  it("leaves out the name and the Turnstile header when there are none", async () => {
    const calls = stubFetch(() => json({ status: true }));
    await httpClient.sendSignInEmail({ email: "a@b.co", returnTo: "https://deskdrawer.work/" });
    const call = calls[0];
    if (!call) throw new Error("no request");
    expect(bodyOf(call)).toEqual({
      email: "a@b.co",
      metadata: { returnTo: "https://deskdrawer.work/" },
    });
    expect(new Headers(call.init.headers).has(TURNSTILE_HEADER)).toBe(false);
  });

  it("checks a code", async () => {
    const calls = stubFetch(() => json({ email: "ada@example.com" }));
    await expect(
      httpClient.verifyCode({ email: "ada@example.com", otp: "123456" }),
    ).resolves.toEqual({ email: "ada@example.com" });
    expect(calls[0]?.url).toBe("/api/auth/sign-in/email-otp");
    expect(calls[0] && bodyOf(calls[0])).toEqual({ email: "ada@example.com", otp: "123456" });
  });

  it("confirms a link and returns the stored destination", async () => {
    stubFetch(() =>
      json({ email: "ada@example.com", redirect: "https://tidemark.deskdrawer.work/" }),
    );
    await expect(httpClient.confirmLink("t0k")).resolves.toEqual({
      email: "ada@example.com",
      redirect: "https://tidemark.deskdrawer.work/",
    });
  });

  it("reads the session from /api/auth/session", async () => {
    const calls = stubFetch(() => json({ user: null }));
    await expect(httpClient.session()).resolves.toBeNull();
    expect(calls[0]?.url).toBe("/api/auth/session");
  });

  it("signs out everywhere by revoking sessions, then expiring this cookie", async () => {
    const calls = stubFetch(() => json({ ok: true }));
    await httpClient.signOutEverywhere();
    expect(calls.map((c) => c.url)).toEqual(["/api/auth/revoke-sessions", "/api/auth/sign-out"]);
  });

  it("turns { error: { code, message } } into an ApiError", async () => {
    stubFetch(() => json({ error: { code: "INVALID_OTP", message: "Invalid code" } }, 400));
    const error = await httpClient
      .verifyCode({ email: "a@b.co", otp: "000000" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: "INVALID_OTP", message: "Invalid code" });
  });

  it("reports no network as status 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    await expect(httpClient.session()).rejects.toMatchObject({ status: 0 });
  });
});

describe("httpClient passkeys", () => {
  it("fetches options and signs in without a token in sight", async () => {
    const calls = stubFetch((call) =>
      call.url === ENDPOINTS.passkeyAuthOptions
        ? json({ challenge: "c", rpId: "localhost" })
        : json({ email: "ada@example.com" }),
    );
    await expect(httpClient.passkeyAuthenticationOptions()).resolves.toMatchObject({
      challenge: "c",
    });
    await expect(httpClient.passkeySignIn({ id: "x" })).resolves.toEqual({
      email: "ada@example.com",
    });
    expect(calls[0]?.init.method).toBeUndefined();
    expect(calls[1]?.url).toBe("/api/auth/passkey/sign-in");
    expect(bodyOf(calls[1] as Call)).toEqual({ response: { id: "x" } });
    expect(calls[1]?.init.credentials).toBe("same-origin");
  });

  it("surfaces the sign-in failure codes", async () => {
    stubFetch(() => json({ error: { code: "PASSKEY_NOT_FOUND", message: "x" } }, 400));
    await expect(httpClient.passkeySignIn({})).rejects.toMatchObject({
      status: 400,
      code: "PASSKEY_NOT_FOUND",
    });
  });

  it("registers, lists, renames and deletes", async () => {
    const view = {
      id: "p1",
      name: "Chrome on macOS",
      createdAt: 1,
      lastUsedAt: null,
      synced: true,
      credentialId: "c1",
      userHandle: "h1",
    };
    const calls = stubFetch((call) => {
      switch (call.url) {
        case ENDPOINTS.passkeys:
          return json({ passkeys: [view], fresh: true, rpId: "localhost" });
        case ENDPOINTS.passkeyDelete:
          return json({ ok: true, credentialId: "c1", userHandle: "h1" });
        case ENDPOINTS.passkeyRename:
          return json({ passkey: { ...view, name: "Work" } });
        default:
          return json({ passkey: view });
      }
    });
    await expect(httpClient.passkeyRegister({ id: "c1" })).resolves.toEqual(view);
    await expect(httpClient.passkeys()).resolves.toMatchObject({ fresh: true, rpId: "localhost" });
    await expect(httpClient.renamePasskey("p1", "Work")).resolves.toMatchObject({ name: "Work" });
    await expect(httpClient.deletePasskey("p1")).resolves.toEqual({
      credentialId: "c1",
      userHandle: "h1",
    });
    expect(calls.map((c) => c.url)).toEqual([
      "/api/auth/passkey/verify-registration",
      "/api/auth/passkey/list",
      "/api/auth/passkey/rename",
      "/api/auth/passkey/delete",
    ]);
    expect(bodyOf(calls[2] as Call)).toEqual({ id: "p1", name: "Work" });
  });

  it("calls an old session not fresh", async () => {
    stubFetch(() => json({ code: "SESSION_NOT_FRESH", message: "Session is not fresh" }, 403));
    await expect(httpClient.passkeyRegistrationOptions()).rejects.toMatchObject({
      status: 403,
      code: "SESSION_NOT_FRESH",
    });
  });
});

describe("httpClient Google (M6)", () => {
  it("sends only the destination, never callback URLs", async () => {
    const calls = stubFetch(() => json({ url: "https://accounts.google.com/o/oauth2/v2/auth?x" }));
    await expect(
      httpClient.googleSignIn({ returnTo: "https://tidemark.deskdrawer.work/entries/7" }),
    ).resolves.toEqual({ url: "https://accounts.google.com/o/oauth2/v2/auth?x" });
    expect(calls[0]?.url).toBe("/api/auth/sign-in/social");
    expect(bodyOf(calls[0] as Call)).toEqual({
      provider: "google",
      returnTo: "https://tidemark.deskdrawer.work/entries/7",
    });
  });

  it("reads, connects and disconnects the account page's Google row", async () => {
    const calls = stubFetch((call) =>
      call.url === ENDPOINTS.google
        ? json({ account: { email: "ada@gmail.com", connectedAt: 1 }, fresh: true })
        : call.url === ENDPOINTS.googleLink
          ? json({ url: "https://accounts.google.com/o/oauth2/v2/auth?y" })
          : json({ ok: true }),
    );
    await expect(httpClient.googleStatus()).resolves.toEqual({
      account: { email: "ada@gmail.com", connectedAt: 1 },
      fresh: true,
    });
    await expect(httpClient.connectGoogle()).resolves.toEqual({
      url: "https://accounts.google.com/o/oauth2/v2/auth?y",
    });
    await httpClient.disconnectGoogle();
    expect(calls.map((c) => [c.url, c.init.method])).toEqual([
      ["/api/auth/google", undefined],
      ["/api/auth/google/link", "POST"],
      ["/api/auth/google/unlink", "POST"],
    ]);
  });

  it("calls an old session not fresh when connecting", async () => {
    stubFetch(() => json({ error: { code: "SESSION_NOT_FRESH", message: "x" } }, 403));
    await expect(httpClient.connectGoogle()).rejects.toMatchObject({
      status: 403,
      code: "SESSION_NOT_FRESH",
    });
  });
});

describe("errorFrom", () => {
  it("accepts better-auth's bare { code, message }", () => {
    expect(errorFrom(403, { code: "TOO_MANY_ATTEMPTS", message: "x" })).toMatchObject({
      status: 403,
      code: "TOO_MANY_ATTEMPTS",
    });
  });

  it("calls any 429 rate_limited", () => {
    expect(errorFrom(429, null).code).toBe("rate_limited");
  });

  it("has a message even for an empty body", () => {
    expect(errorFrom(500, "nope").message).toMatch(/went wrong/);
  });
});

describe("continueUrl", () => {
  it("encodes the destination", () => {
    expect(continueUrl("https://tidemark.deskdrawer.work/a?b=c#d")).toBe(
      "/api/continue?return_to=https%3A%2F%2Ftidemark.deskdrawer.work%2Fa%3Fb%3Dc%23d",
    );
  });
});
