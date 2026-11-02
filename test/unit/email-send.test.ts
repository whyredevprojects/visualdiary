import { env as testEnv } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmailNotConfiguredError, sendEmail } from "../../src/worker/email/send";
import type { Env } from "../../src/worker/env";

const env = testEnv as unknown as Env;

const email = { to: "a@example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi http://link" };
afterEach(() => vi.restoreAllMocks());

describe("sendEmail without RESEND_API_KEY", () => {
  it("prints the email in local development (plain-http origin)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await sendEmail(
      { ...env, RESEND_API_KEY: "", BETTER_AUTH_URL: "http://localhost:5173" },
      email,
    );
    expect(log).toHaveBeenCalledWith(expect.stringContaining("http://link"));
  });

  it("refuses everywhere else, so links never land in production logs", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(
      sendEmail({ ...env, RESEND_API_KEY: "", BETTER_AUTH_URL: "https://diary.example" }, email),
    ).rejects.toBeInstanceOf(EmailNotConfiguredError);
    await expect(sendEmail({ ...env, RESEND_API_KEY: "" }, email)).rejects.toBeInstanceOf(
      EmailNotConfiguredError,
    );
    expect(log).not.toHaveBeenCalled();
  });

  it("requires EMAIL_FROM alongside the key", async () => {
    await expect(
      sendEmail({ ...env, RESEND_API_KEY: "re_x", EMAIL_FROM: "" }, email),
    ).rejects.toBeInstanceOf(EmailNotConfiguredError);
  });

  it("surfaces Resend errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response('{"message":"domain not verified"}', { status: 403 }),
    );
    await expect(
      sendEmail({ ...env, RESEND_API_KEY: "re_x", EMAIL_FROM: "a@b.c" }, email),
    ).rejects.toThrow(/403.*domain not verified/);
  });
});
