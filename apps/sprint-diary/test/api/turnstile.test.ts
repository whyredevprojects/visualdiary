import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicConfigDto } from "../../src/shared/api-types";
import { app } from "../../src/worker/app";
import { ORIGIN } from "../helpers";

// getAuth() caches per env object: one shared copy for the file.
const guarded = {
  ...env,
  TURNSTILE_SITE_KEY: "0x4AAAAAAA-site",
  TURNSTILE_SECRET_KEY: "0x4AAAAAAA-secret",
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "Diary <diary@example.com>",
};

let verifyCalls: FormData[] = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  verifyCalls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("https://challenges.cloudflare.com/turnstile/v0/siteverify")) {
      const form = init?.body as FormData;
      verifyCalls.push(form);
      const token = form.get("response");
      const hostname = token === "token-other-site" ? "evil.example" : "diary.test";
      return Response.json({
        success: token === "good-token" || token === "token-other-site",
        hostname,
      });
    }
    if (url === "https://api.resend.com/emails") return Response.json({ id: "e" });
    return realFetch(input, init);
  });
});
afterEach(() => vi.restoreAllMocks());

let ip = 0;
function post(path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    "Content-Type": "application/json",
    "CF-Connecting-IP": `10.253.0.${++ip}`,
  };
  if (token) headers["X-Turnstile-Token"] = token;
  return app.fetch(
    new Request(`${ORIGIN}${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
    guarded,
  );
}

const email = () => `t-${crypto.randomUUID().slice(0, 8)}@example.com`;
const GUARDED = [
  ["/api/auth/sign-in/magic-link", () => ({ email: email(), callbackURL: "/" })],
  // The sign-up page sends the same request with a name.
  ["/api/auth/sign-in/magic-link", () => ({ name: "T", email: email(), callbackURL: "/" })],
] as const;

describe("Turnstile", () => {
  it.each(GUARDED)("%s requires a token", async (path, body) => {
    const res = await post(path, body());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "captcha_failed" } });
    expect(verifyCalls).toHaveLength(0);
  });

  it.each(GUARDED)("%s rejects a failed check", async (path, body) => {
    expect((await post(path, body(), "bad-token")).status).toBe(403);
  });

  it.each(GUARDED)("%s rejects a token minted for another site", async (path, body) => {
    expect((await post(path, body(), "token-other-site")).status).toBe(403);
  });

  it.each(GUARDED)("%s passes with a valid token", async (path, body) => {
    expect((await post(path, body(), "good-token")).status).toBe(200);
    const sent = verifyCalls[0];
    expect(sent?.get("secret")).toBe("0x4AAAAAAA-secret");
    expect(sent?.get("remoteip")).toMatch(/^10\.253\./);
  });

  it("answers 503 (not 500, never a pass) when Cloudflare can't be reached", async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new TypeError("network down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post(
      "/api/auth/sign-in/magic-link",
      { email: email(), callbackURL: "/" },
      "good-token",
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "captcha_unavailable" } });
  });

  it("does not guard checking a code (the code proves the email arrived)", async () => {
    const res = await post("/api/auth/sign-in/email-otp", { email: email(), otp: "123456" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_OTP" });
    expect(verifyCalls).toHaveLength(0);
  });

  it("publishes the site key only when Turnstile is enabled", async () => {
    const on = await app.fetch(new Request(`${ORIGIN}/api/config`), guarded);
    expect(await on.json()).toEqual<PublicConfigDto>({ turnstileSiteKey: "0x4AAAAAAA-site" });
    const off = await app.fetch(new Request(`${ORIGIN}/api/config`), {
      ...env,
      TURNSTILE_SITE_KEY: "x",
    });
    expect(await off.json()).toEqual<PublicConfigDto>({ turnstileSiteKey: null });
  });
});
