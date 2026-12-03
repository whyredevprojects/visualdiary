import { afterEach, describe, expect, it, vi } from "vitest";
import {
  devMailboxEnabled,
  type EmailBindings,
  EmailNotConfiguredError,
  readDevMailbox,
  sendEmail,
  senderOf,
} from "../src/server/email";

const env: EmailBindings = {};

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

describe("dev mailbox", () => {
  const dev = { RESEND_API_KEY: "", BETTER_AUTH_URL: "http://localhost:5173", DEV_MAILBOX: "1" };

  it("keeps the last email per recipient when on, in local development", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(devMailboxEnabled(dev)).toBe(true);
    await sendEmail(dev, { ...email, to: "Box@Example.com", subject: "first" });
    await sendEmail(dev, { ...email, to: "box@example.com", subject: "second" });
    expect(readDevMailbox("box@example.com")?.subject).toBe("second");
  });

  it("is off without the flag, with a real origin, or with an email provider", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(devMailboxEnabled({ ...dev, DEV_MAILBOX: "" })).toBe(false);
    expect(devMailboxEnabled({ ...dev, BETTER_AUTH_URL: "https://t.example" })).toBe(false);
    expect(devMailboxEnabled({ ...dev, RESEND_API_KEY: "re_x" })).toBe(false);
    await sendEmail({ ...dev, DEV_MAILBOX: "" }, { ...email, to: "quiet@example.com" });
    expect(readDevMailbox("quiet@example.com")).toBeUndefined();
  });
});

describe("senderOf", () => {
  it("names the app in front of EMAIL_FROM_ADDRESS (central login)", () => {
    expect(
      senderOf({ EMAIL_FROM_ADDRESS: "noreply@mail.deskdrawer.work" }, { fromName: "Tidemark" }),
    ).toBe('"Tidemark" <noreply@mail.deskdrawer.work>');
  });

  it("keeps header syntax out of the display name", () => {
    const env = { EMAIL_FROM_ADDRESS: "n@x.test" };
    expect(senderOf(env, { fromName: 'A "B" <c>\r\nBcc: d\\' })).toBe('"A B cBcc: d" <n@x.test>');
    expect(senderOf(env, { fromName: "\r\n" })).toBe("n@x.test");
  });

  it("uses EMAIL_FROM otherwise, or nothing", () => {
    expect(senderOf({ EMAIL_FROM: "Diary <d@x.test>" }, {})).toBe("Diary <d@x.test>");
    expect(senderOf({ EMAIL_FROM: "Diary <d@x.test>" }, { fromName: "Tidemark" })).toBe(
      "Diary <d@x.test>",
    );
    expect(senderOf({}, { fromName: "Tidemark" })).toBeNull();
  });
});
