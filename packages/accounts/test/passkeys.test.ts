import { describe, expect, it } from "vitest";
import { passkeyAddedEmail } from "../src/server/email-templates";
import {
  deviceName,
  normalizePasskeyName,
  PasskeyConfigError,
  passkeyConfig,
  passkeyLabel,
} from "../src/server/passkeys";

describe("passkeyConfig", () => {
  it("uses the configured RP ID and only the login origin", () => {
    expect(
      passkeyConfig({
        BETTER_AUTH_URL: "https://accounts.deskdrawer.work",
        PASSKEY_RP_ID: " DeskDrawer.work ",
      }),
    ).toEqual({ rpID: "deskdrawer.work", origin: "https://accounts.deskdrawer.work" });
    // The RP ID may also be the host itself.
    expect(
      passkeyConfig({
        BETTER_AUTH_URL: "https://deskdrawer.work/",
        PASSKEY_RP_ID: "deskdrawer.work",
      }),
    ).toEqual({ rpID: "deskdrawer.work", origin: "https://deskdrawer.work" });
  });

  it("is always localhost on a plain-http localhost origin", () => {
    for (const rpId of [{}, { PASSKEY_RP_ID: "" }, { PASSKEY_RP_ID: "deskdrawer.work" }]) {
      expect(passkeyConfig({ BETTER_AUTH_URL: "http://localhost:5176", ...rpId })).toEqual({
        rpID: "localhost",
        origin: "http://localhost:5176",
      });
    }
  });

  it("refuses to run without a login origin", () => {
    expect(() => passkeyConfig({ PASSKEY_RP_ID: "deskdrawer.work" })).toThrow(PasskeyConfigError);
  });

  it.each([
    ["no RP ID on https (the plugin would default to the host)", { PASSKEY_RP_ID: "" }],
    ["an RP ID that doesn't cover the host", { PASSKEY_RP_ID: "example.com" }],
    ["a look-alike", { PASSKEY_RP_ID: "drawer.work" }],
    ["a child of the host", { PASSKEY_RP_ID: "x.accounts.deskdrawer.work" }],
  ])("refuses %s", (_, vars) => {
    const env = { BETTER_AUTH_URL: "https://accounts.deskdrawer.work", ...vars };
    expect(() => passkeyConfig(env)).toThrow(PasskeyConfigError);
  });

  it("refuses plain http anywhere but localhost", () => {
    expect(() =>
      passkeyConfig({
        BETTER_AUTH_URL: "http://accounts.deskdrawer.work",
        PASSKEY_RP_ID: "deskdrawer.work",
      }),
    ).toThrow(PasskeyConfigError);
  });
});

describe("deviceName", () => {
  it.each([
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
      "Chrome on macOS",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
      "Safari on macOS",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0",
      "Edge on Windows",
    ],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", "Firefox on Linux"],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
      "iPhone",
    ],
    [
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36",
      "Chrome on Android",
    ],
    ["curl/8.0", "Passkey"],
    ["<script>alert(1)</script>", "Passkey"],
    [null, "Passkey"],
  ])("%s → %s", (ua, name) => {
    expect(deviceName(ua)).toBe(name);
  });
});

describe("passkey names", () => {
  it("labels by name, else the authenticator, else Passkey", () => {
    expect(passkeyLabel({ name: "Work laptop", aaguid: null })).toBe("Work laptop");
    expect(passkeyLabel({ name: " ", aaguid: "bada5566-a7aa-401f-bd96-45619a55120d" })).toBe(
      "1Password",
    );
    expect(passkeyLabel({ aaguid: "00000000-0000-0000-0000-000000000000" })).toBe("Passkey");
  });

  it("trims, drops control characters and caps the length", () => {
    expect(normalizePasskeyName("  Phone\u0000\n ")).toBe("Phone");
    expect(normalizePasskeyName("")).toBeNull();
    expect(normalizePasskeyName("\u0007")).toBeNull();
    expect(normalizePasskeyName("x".repeat(81))).toBeNull();
    expect(normalizePasskeyName(42)).toBeNull();
  });
});

describe("passkey added email", () => {
  const brand = { productName: "Desk Drawer", accountName: "Desk Drawer", accent: "#8a6a2f" };
  const email = passkeyAddedEmail(brand, "a@example.com", {
    passkeyName: "Chrome on macOS",
    accountUrl: "https://accounts.deskdrawer.work/account",
  });

  it("says what happened and what to do if it wasn't you", () => {
    expect(email.to).toBe("a@example.com");
    expect(email.subject).toBe("A passkey was added to your Desk Drawer account");
    expect(email.text).toContain("“Chrome on macOS”");
    expect(email.text).toContain("remove the passkey and sign out everywhere");
    expect(email.text).toContain("https://accounts.deskdrawer.work/account");
    expect(email.html).toContain('href="https://accounts.deskdrawer.work/account"');
    expect(email.html).toContain("background:#8a6a2f");
  });

  it("escapes interpolated values", () => {
    const evil = passkeyAddedEmail({ productName: "<b>x</b>" }, "a@example.com", {
      passkeyName: "<img src=x>",
      accountUrl: 'https://x/"><script>',
    });
    expect(evil.html).not.toContain("<img src=x>");
    expect(evil.html).not.toContain("<b>x</b>");
    expect(evil.html).not.toContain('"><script>');
  });
});
